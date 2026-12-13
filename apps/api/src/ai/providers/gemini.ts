import { httpJson, httpRaw } from "../http.js";
import { extractJson } from "../jsonSchema.js";
import { ProviderError, type BinaryResult, type ImageProvider, type ImageRequest, type ProviderContext, type TextProvider, type TextRequest, type TextResult } from "../types.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType: string; data: string } }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  promptFeedback?: { blockReason?: string };
}

export const geminiTextProvider: TextProvider = {
  name: "gemini",
  async generate<T>(req: TextRequest<T>, ctx: ProviderContext): Promise<TextResult<T>> {
    if (!ctx.apiKey) throw new ProviderError("gemini", "API key not configured", false);
    const model = ctx.model || "gemini-2.5-flash";
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: "user", parts: [{ text: req.prompt + (req.schema ? "\n\nReturn ONLY valid JSON." : "") }] }],
      generationConfig: { maxOutputTokens: req.maxTokens ?? 8192, ...(req.schema ? { responseMimeType: "application/json" } : {}) },
      ...(req.webSearch ? { tools: [{ google_search: {} }] } : {}),
    };
    const data = await httpJson<GeminiResponse>("gemini", `${BASE}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": ctx.apiKey },
      body: JSON.stringify(body),
    });
    if (data.promptFeedback?.blockReason) throw new ProviderError("gemini", `Blocked: ${data.promptFeedback.blockReason}`, false);
    const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
    if (!text) throw new ProviderError("gemini", "Empty response", true);
    let json: T | undefined;
    if (req.schema) {
      const parsed = req.schema.safeParse(extractJson(text));
      if (!parsed.success) throw new ProviderError("gemini", "Output failed validation", true);
      json = parsed.data;
    }
    return { text, json, model, inputTokens: data.usageMetadata?.promptTokenCount, outputTokens: data.usageMetadata?.candidatesTokenCount };
  },
};

export const geminiImageProvider: ImageProvider = {
  name: "gemini",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("gemini", "API key not configured", false);
    const model = ctx.model || "gemini-2.5-flash-image";
    const aspect = req.width === req.height ? "1:1" : req.height / req.width > 1.6 ? "9:16" : "4:5";
    const res = await httpRaw("gemini", `${BASE}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": ctx.apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${req.prompt}. Aspect ratio ${aspect}. No text, no letters, no watermark.` }] }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } },
      }),
    });
    const data = (await res.json()) as GeminiResponse;
    const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
    if (!part?.inlineData) throw new ProviderError("gemini", "No image returned", true);
    return { data: Buffer.from(part.inlineData.data, "base64"), mimeType: part.inlineData.mimeType, model };
  },
};
