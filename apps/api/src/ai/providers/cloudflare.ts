import { httpRaw } from "../http.js";
import { ProviderError, type BinaryResult, type ImageProvider, type ImageRequest, type ProviderContext } from "../types.js";

export const CF_DEFAULT_MODEL = "@cf/black-forest-labs/flux-2-klein-9b";

/**
 * Output size for the model: the same aspect ratio as the post, about one megapixel (FLUX.2 klein is billed per
 * megapixel, so ~1 MP keeps an image inside the free daily allowance), multiples of 16. The compositor upscales
 * to the exact platform size.
 */
export function modelSize(width: number, height: number, megapixels = 1.05): { width: number; height: number } {
  const ratio = width / height;
  const h = Math.sqrt((megapixels * 1_000_000) / ratio);
  const w = h * ratio;
  const r16 = (n: number) => Math.max(256, Math.round(n / 16) * 16);
  return { width: r16(w), height: r16(h) };
}

/** Cloudflare Workers AI text-to-image: FLUX.2 (klein 9B / dev), FLUX.1 schnell, Leonardo Lucid Origin / Phoenix. */
export const cloudflareImageProvider: ImageProvider = {
  name: "cloudflare",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    const accountId = ctx.extra?.accountId as string | undefined;
    if (!ctx.apiKey || !accountId) throw new ProviderError("cloudflare", "API token or account id not configured", false);
    const model = ctx.model || CF_DEFAULT_MODEL;
    const base = (ctx.extra?.baseUrl as string) || "https://api.cloudflare.com/client/v4";
    const url = `${base}/accounts/${accountId}/ai/run/${model}`;
    const size = modelSize(req.width, req.height);
    const prompt = req.prompt.slice(0, 2000);
    let res: Response;
    if (model.includes("flux-2")) {
      // FLUX.2 takes multipart/form-data.
      const form = new FormData();
      form.set("prompt", prompt);
      form.set("width", String(size.width));
      form.set("height", String(size.height));
      if (model.includes("dev")) form.set("steps", "25");
      if (req.seed != null) form.set("seed", String(req.seed % 2_147_483_647));
      res = await httpRaw("cloudflare", url, { method: "POST", headers: { authorization: `Bearer ${ctx.apiKey}` }, body: form, timeoutMs: 180_000 });
    } else {
      const body: Record<string, unknown> = { prompt, seed: req.seed != null ? req.seed % 2_147_483_647 : undefined };
      if (model.includes("flux-1-schnell")) body.steps = 8;
      else { body.width = Math.min(size.width, 1440); body.height = Math.min(size.height, 1440); }
      if (req.negativePrompt && /stable-diffusion|dreamshaper/.test(model)) body.negative_prompt = req.negativePrompt;
      res = await httpRaw("cloudflare", url, { method: "POST", headers: { authorization: `Bearer ${ctx.apiKey}`, "content-type": "application/json" }, body: JSON.stringify(body), timeoutMs: 180_000 });
    }
    const ct = res.headers.get("content-type") ?? "";
    if (ct.startsWith("image/")) return { data: Buffer.from(await res.arrayBuffer()), mimeType: ct, model, costUsd: 0 };
    const json = (await res.json()) as { result?: { image?: string }; success?: boolean; errors?: { message: string; code?: number }[] };
    if (!json.result?.image) {
      const msg = json.errors?.[0]?.message ?? "No image returned";
      // Content filter refusals are not worth retrying with the same prompt.
      throw new ProviderError("cloudflare", msg, !/nsfw|flagged|safety/i.test(msg));
    }
    return { data: Buffer.from(json.result.image, "base64"), mimeType: "image/jpeg", model, costUsd: 0 };
  },
};
