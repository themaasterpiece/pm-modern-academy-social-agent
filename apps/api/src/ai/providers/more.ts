import { httpJson, httpRaw } from "../http.js";
import { extractJson } from "../jsonSchema.js";
import {
  ProviderError, type BinaryResult, type ImageProvider, type ImageRequest, type ProviderContext, type TextProvider, type TextRequest, type TextResult,
  type VideoProvider, type VideoRequest, type VoiceProvider, type VoiceRequest,
} from "../types.js";

/**
 * Adapters for the wider provider list. Most AI companies offer an OpenAI-compatible API (same request shape,
 * different address), so one adapter serves OpenAI, Groq, Mistral, DeepSeek, xAI, OpenRouter, Together, Perplexity,
 * Cerebras and any provider the admin adds by hand ("Other provider": name, address, model, key).
 */

const base = (ctx: ProviderContext, fallback?: string) => {
  const b = ((ctx.extra?.baseUrl as string) || fallback || "").trim().replace(/\/+$/, "");
  if (!b) throw new ProviderError("openai_compat", "API address (base URL) not configured", false);
  return b;
};

interface ChatResponse {
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  citations?: string[];
}

/** OpenAI-compatible /chat/completions. JSON output is requested in the prompt and checked (one repair attempt). */
export function openaiCompatText(name: string, defaultBase?: string, opts: { webSearch?: boolean } = {}): TextProvider {
  return {
    name,
    supportsVision: true,
    supportsWebSearch: opts.webSearch,
    async generate<T>(req: TextRequest<T>, ctx: ProviderContext): Promise<TextResult<T>> {
      if (!ctx.apiKey) throw new ProviderError(name, "API key not configured", false);
      if (!ctx.model) throw new ProviderError(name, "Model not set: edit the provider and choose a model", false);
      const url = `${base(ctx, defaultBase)}/chat/completions`;
      const call = async (prompt: string) => {
        const content = req.images?.length
          ? [...req.images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mimeType};base64,${im.data.toString("base64")}` } })), { type: "text", text: prompt }]
          : prompt;
        const data = await httpJson<ChatResponse>(name, url, {
          method: "POST",
          headers: { authorization: `Bearer ${ctx.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model: ctx.model, max_tokens: req.maxTokens ?? 8192, messages: [{ role: "system", content: req.system }, { role: "user", content }] }),
        });
        const text = (data.choices?.[0]?.message?.content ?? "").trim();
        if (!text) throw new ProviderError(name, "Empty response", true);
        return { text, usage: data.usage, citations: data.citations };
      };
      const basePrompt = req.prompt + (req.schema ? "\n\nReturn ONLY valid JSON, no other text." : "");
      let { text, usage, citations } = await call(basePrompt);
      let json: T | undefined;
      if (req.schema) {
        const check = (t: string) => { try { return req.schema!.safeParse(extractJson(t)); } catch (e) { return { success: false as const, error: e as Error }; } };
        let parsed = check(text);
        if (!parsed.success) {
          ({ text, usage, citations } = await call(`${basePrompt}\n\nYour previous answer was not valid JSON for the required format (${String((parsed.error as Error).message ?? parsed.error).slice(0, 500)}). Answer again with complete, valid JSON only.`));
          parsed = check(text);
          if (!parsed.success) throw new ProviderError(name, "Output failed validation", true);
        }
        json = parsed.data as T;
      }
      return { text, json, model: ctx.model, inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens, citations: citations?.map((u) => ({ url: u })) };
    },
  };
}

/** Lists the models an OpenAI-compatible provider offers (GET /models), for the model dropdown. */
export async function listModels(ctx: ProviderContext, defaultBase?: string): Promise<string[]> {
  const data = await httpJson<{ data?: { id: string }[] }>("openai_compat", `${base(ctx, defaultBase)}/models`, { headers: { authorization: `Bearer ${ctx.apiKey}` }, timeoutMs: 20_000 });
  return (data.data ?? []).map((m) => m.id).sort();
}

const aspect = (w: number, h: number) => (w === h ? "1:1" : h / w > 1.6 ? "9:16" : h > w ? "4:5" : "16:9");

/** Stability AI Stable Image (Core by default; model "ultra" uses Ultra). */
export const stabilityImageProvider: ImageProvider = {
  name: "stability",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("stability", "API key not configured", false);
    const model = ctx.model || "core";
    const form = new FormData();
    form.set("prompt", `${req.prompt}. No text or lettering.`);
    form.set("aspect_ratio", aspect(req.width, req.height));
    form.set("output_format", "png");
    if (req.negativePrompt) form.set("negative_prompt", req.negativePrompt);
    const res = await httpRaw("stability", `https://api.stability.ai/v2beta/stable-image/generate/${model}`, {
      method: "POST", headers: { authorization: `Bearer ${ctx.apiKey}`, accept: "image/*" }, body: form,
    });
    if (res.headers.get("finish-reason") === "CONTENT_FILTERED") throw new ProviderError("stability", "Image was filtered", true);
    return { data: Buffer.from(await res.arrayBuffer()), mimeType: res.headers.get("content-type") ?? "image/png", model };
  },
};

const firstUrl = (o: unknown): string | undefined => {
  if (!o) return undefined;
  if (typeof o === "string") return /^https?:/.test(o) ? o : undefined;
  if (Array.isArray(o)) return firstUrl(o[0]);
  if (typeof o === "object") {
    const r = o as Record<string, unknown>;
    return firstUrl(r.url) ?? firstUrl(r.images) ?? firstUrl(r.image) ?? firstUrl(r.video) ?? firstUrl(r.output);
  }
  return undefined;
};

async function download(provider: string, url: string, fallbackType: string) {
  const f = await httpRaw(provider, url, { timeoutMs: 300_000 });
  return { data: Buffer.from(await f.arrayBuffer()), mimeType: f.headers.get("content-type") ?? fallbackType };
}

interface Prediction { id: string; status: string; output?: unknown; error?: string }

/** Replicate image models (FLUX, Ideogram, Recraft, Imagen, Seedream …). */
export const replicateImageProvider: ImageProvider = {
  name: "replicate",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("replicate", "API token not configured", false);
    const model = ctx.model || "black-forest-labs/flux-schnell";
    let pred = await httpJson<Prediction>("replicate", `https://api.replicate.com/v1/models/${model}/predictions`, {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.apiKey}`, "content-type": "application/json", prefer: "wait=60" },
      body: JSON.stringify({ input: { prompt: `${req.prompt}. No text or lettering.`, aspect_ratio: aspect(req.width, req.height) } }),
    });
    const deadline = Date.now() + 5 * 60_000;
    while (!["succeeded", "failed", "canceled"].includes(pred.status)) {
      if (Date.now() > deadline) throw new ProviderError("replicate", "Timed out waiting for image", true);
      await new Promise((r) => setTimeout(r, 3000));
      pred = await httpJson<Prediction>("replicate", `https://api.replicate.com/v1/predictions/${pred.id}`, { headers: { authorization: `Bearer ${ctx.apiKey}` } });
    }
    if (pred.status !== "succeeded") throw new ProviderError("replicate", pred.error ?? `Prediction ${pred.status}`, pred.status !== "failed");
    const url = firstUrl(pred.output);
    if (!url) throw new ProviderError("replicate", "No image URL", true);
    return { ...(await download("replicate", url, "image/png")), model };
  },
};

/** fal.ai queue API: submit, poll, fetch result. Used for both images and video. */
async function falRun(ctx: ProviderContext, model: string, input: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
  if (!ctx.apiKey) throw new ProviderError("fal", "API key not configured", false);
  const auth = { authorization: `Key ${ctx.apiKey}` };
  const sub = await httpJson<{ request_id: string; status_url: string; response_url: string }>("fal", `https://queue.fal.run/${model}`, {
    method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(input),
  });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const st = await httpJson<{ status: string }>("fal", sub.status_url, { headers: auth });
    if (st.status === "COMPLETED") break;
    if (Date.now() > deadline) throw new ProviderError("fal", "Timed out", true);
    await new Promise((r) => setTimeout(r, 4000));
  }
  return httpJson("fal", sub.response_url, { headers: auth });
}

export const falImageProvider: ImageProvider = {
  name: "fal",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    const model = ctx.model || "fal-ai/flux/schnell";
    const size = req.width === req.height ? "square_hd" : req.height > req.width ? "portrait_4_3" : "landscape_4_3";
    const out = await falRun(ctx, model, { prompt: `${req.prompt}. No text or lettering.`, image_size: size, aspect_ratio: aspect(req.width, req.height), num_images: 1 }, 5 * 60_000);
    const url = firstUrl(out);
    if (!url) throw new ProviderError("fal", "No image URL", true);
    return { ...(await download("fal", url, "image/png")), model };
  },
};

export const falVideoProvider: VideoProvider = {
  name: "fal",
  async generate(req: VideoRequest, ctx: ProviderContext): Promise<BinaryResult> {
    const model = ctx.model || "fal-ai/kling-video/v2.1/standard/text-to-video";
    const input: Record<string, unknown> = { prompt: req.prompt, aspect_ratio: aspect(req.width, req.height), duration: String(Math.min(10, Math.max(5, Math.round(req.durationSec)))) };
    if (req.image) input.image_url = `data:image/png;base64,${req.image.toString("base64")}`;
    const out = await falRun(ctx, model, input, 15 * 60_000);
    const url = firstUrl(out);
    if (!url) throw new ProviderError("fal", "No video URL", true);
    return { ...(await download("fal", url, "video/mp4")), model };
  },
};

/** OpenAI-compatible /audio/speech (OpenAI TTS and compatible services). */
export function openaiCompatSpeech(name: string, defaultBase?: string): VoiceProvider {
  return {
    name,
    async synthesize(req: VoiceRequest, ctx: ProviderContext): Promise<BinaryResult> {
      if (!ctx.apiKey) throw new ProviderError(name, "API key not configured", false);
      const model = ctx.model || "gpt-4o-mini-tts";
      const voice = (ctx.extra?.voice as string) || "alloy";
      const res = await httpRaw(name, `${base(ctx, defaultBase)}/audio/speech`, {
        method: "POST",
        headers: { authorization: `Bearer ${ctx.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model, voice, input: req.text, response_format: "mp3", ...(model.includes("tts") && req.language !== "en" ? { instructions: "Speak in a warm Indian accent." } : {}) }),
      });
      return { data: Buffer.from(await res.arrayBuffer()), mimeType: "audio/mpeg", model };
    },
  };
}

/** Sarvam AI (Indian voices: Hindi, English and other Indian languages). */
export const sarvamVoiceProvider: VoiceProvider = {
  name: "sarvam",
  async synthesize(req: VoiceRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("sarvam", "API key not configured", false);
    const model = ctx.model || "bulbul:v4-flash";
    const speaker = (ctx.extra?.speaker as string) || undefined;
    const json = await httpJson<{ audios?: string[] }>("sarvam", "https://api.sarvam.ai/text-to-speech", {
      method: "POST",
      headers: { "api-subscription-key": ctx.apiKey, "content-type": "application/json" },
      body: JSON.stringify({ text: req.text.slice(0, 2500), language_code: req.language === "en" ? "en-IN" : "hi-IN", model, ...(speaker ? { speaker } : {}) }),
    });
    if (!json.audios?.length) throw new ProviderError("sarvam", "No audio returned", true);
    return { data: Buffer.from(json.audios[0], "base64"), mimeType: "audio/wav", model };
  },
};
