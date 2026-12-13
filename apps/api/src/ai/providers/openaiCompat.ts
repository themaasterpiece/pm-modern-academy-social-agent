import { httpJson, httpRaw } from "../http.js";
import { ProviderError, type BinaryResult, type ImageProvider, type ImageRequest, type ProviderContext } from "../types.js";

/** Any OpenAI-compatible /images/generations endpoint (OpenAI, Together, local gateways). Paid in most cases. */
export const openaiCompatImageProvider: ImageProvider = {
  name: "openai_compat",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("openai_compat", "API key not configured", false);
    const base = (ctx.extra?.baseUrl as string) || "https://api.openai.com/v1";
    const model = ctx.model || "gpt-image-1";
    const size = req.width === req.height ? "1024x1024" : "1024x1536";
    const json = await httpJson<{ data?: { b64_json?: string; url?: string }[] }>("openai_compat", `${base}/images/generations`, {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model, prompt: `${req.prompt}. No text or lettering.`, size, n: 1 }),
    });
    const item = json.data?.[0];
    if (item?.b64_json) return { data: Buffer.from(item.b64_json, "base64"), mimeType: "image/png", model };
    if (item?.url) {
      const img = await httpRaw("openai_compat", item.url);
      return { data: Buffer.from(await img.arrayBuffer()), mimeType: img.headers.get("content-type") ?? "image/png", model };
    }
    throw new ProviderError("openai_compat", "No image returned", true);
  },
};

/** Pollinations public endpoint — free, no key, best-effort availability. */
export const pollinationsImageProvider: ImageProvider = {
  name: "pollinations",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    const model = ctx.model || "flux";
    const url = new URL(`https://image.pollinations.ai/prompt/${encodeURIComponent(`${req.prompt}. No text.`)}`);
    url.searchParams.set("width", String(Math.min(req.width, 1024)));
    url.searchParams.set("height", String(Math.round((Math.min(req.width, 1024) * req.height) / req.width)));
    url.searchParams.set("model", model);
    url.searchParams.set("nologo", "true");
    if (req.seed) url.searchParams.set("seed", String(req.seed));
    const res = await httpRaw("pollinations", url.toString(), { timeoutMs: 180_000 });
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.startsWith("image/")) throw new ProviderError("pollinations", "Response was not an image", true);
    return { data: Buffer.from(await res.arrayBuffer()), mimeType: ct, model };
  },
};
