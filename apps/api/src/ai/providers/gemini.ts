import { httpJson, httpRaw } from "../http.js";
import { extractJson, toStrictJsonSchema } from "../jsonSchema.js";
import { ProviderError, type BinaryResult, type ImageProvider, type ImageRequest, type ProviderContext, type TextProvider, type TextRequest, type TextResult } from "../types.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType: string; data: string } }[] }; finishReason?: string; groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  promptFeedback?: { blockReason?: string };
}

export const GEMINI_DEFAULT_TEXT_MODEL = "gemini-3.5-flash-lite";

/** Delays (ms) between retries when Gemini answers 503 "high demand" or 429. Tests can shorten them. */
export const geminiRetry = { delaysMs: [4000, 12000] };

/**
 * Gemini's free tier often answers 503 "model overloaded" for a few seconds at a time.
 * Without a retry the post falls back to the plain template copy, so wait and try again first.
 */
async function withBusyRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const status = err instanceof ProviderError ? err.status : undefined;
      if (i >= geminiRetry.delaysMs.length || (status !== 503 && status !== 429 && status !== 500)) throw err;
      await new Promise((r) => setTimeout(r, geminiRetry.delaysMs[i]));
    }
  }
}

export const geminiTextProvider: TextProvider = {
  name: "gemini",
  // Grounding with Google Search (free daily allowance on the free tier).
  supportsWebSearch: true,
  supportsVision: true,
  async generate<T>(req: TextRequest<T>, ctx: ProviderContext): Promise<TextResult<T>> {
    if (!ctx.apiKey) throw new ProviderError("gemini", "API key not configured", false);
    const model = ctx.model || GEMINI_DEFAULT_TEXT_MODEL;
    // Native structured output (JSON Schema) when a schema is given; Google Search grounding can't be combined with it.
    const nativeSchema = !!req.schema && !req.webSearch;
    const call = async (prompt: string) => {
      const body = {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts: [...(req.images ?? []).map((im) => ({ inline_data: { mime_type: im.mimeType, data: im.data.toString("base64") } })), { text: prompt }] }],
        generationConfig: {
          maxOutputTokens: req.maxTokens ?? 8192,
          ...(nativeSchema ? { responseMimeType: "application/json", responseJsonSchema: toStrictJsonSchema(req.schema!) } : {}),
        },
        ...(req.webSearch ? { tools: [{ google_search: {} }] } : {}),
      };
      const data = await withBusyRetry(() => httpJson<GeminiResponse>("gemini", `${(ctx.extra?.baseUrl as string) || BASE}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": ctx.apiKey! },
        body: JSON.stringify(body),
      }));
      if (data.promptFeedback?.blockReason) throw new ProviderError("gemini", `Blocked: ${data.promptFeedback.blockReason}`, false);
      const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
      if (!text) throw new ProviderError("gemini", "Empty response", true);
      const cites = (data.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []).filter((c) => c.web?.uri).map((c) => ({ url: c.web!.uri!, title: c.web!.title }));
      return { text, usage: data.usageMetadata, cites };
    };
    const basePrompt = req.prompt + (req.schema && !nativeSchema ? "\n\nReturn ONLY valid JSON." : "");
    let { text, usage, cites } = await call(basePrompt);
    let json: T | undefined;
    if (req.schema) {
      const check = (t: string) => {
        try { return req.schema!.safeParse(extractJson(t)); } catch (e) { return { success: false as const, error: e as Error }; }
      };
      let parsed = check(text);
      if (!parsed.success) {
        // One repair attempt with the validation error, then give up (the router falls back).
        const problem = String((parsed.error as Error).message ?? parsed.error).slice(0, 600);
        ({ text, usage, cites } = await call(`${basePrompt}\n\nYour previous answer did not match the required JSON format (${problem}). Answer again with complete, valid JSON only.`));
        parsed = check(text);
        if (!parsed.success) throw new ProviderError("gemini", `Output failed validation: ${String((parsed.error as Error).message ?? parsed.error).slice(0, 300)}`, true);
      }
      json = parsed.data as T;
    }
    return { text, json, model, inputTokens: usage?.promptTokenCount, outputTokens: usage?.candidatesTokenCount, citations: cites.length ? cites : undefined };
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
