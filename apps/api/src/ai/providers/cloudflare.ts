import { httpRaw } from "../http.js";
import { ProviderError, type BinaryResult, type ImageProvider, type ImageRequest, type ProviderContext } from "../types.js";

/** Cloudflare Workers AI text-to-image (FLUX.1 schnell by default; free daily allocation on Workers AI). */
export const cloudflareImageProvider: ImageProvider = {
  name: "cloudflare",
  async generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult> {
    const accountId = ctx.extra?.accountId as string | undefined;
    if (!ctx.apiKey || !accountId) throw new ProviderError("cloudflare", "API token or account id not configured", false);
    const model = ctx.model || "@cf/black-forest-labs/flux-1-schnell";
    const base = (ctx.extra?.baseUrl as string) || "https://api.cloudflare.com/client/v4";
    const res = await httpRaw("cloudflare", `${base}/accounts/${accountId}/ai/run/${model}`, {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ prompt: `${req.prompt}. No text, no lettering, no watermark.`, steps: 6, seed: req.seed }),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (ct.startsWith("image/")) return { data: Buffer.from(await res.arrayBuffer()), mimeType: ct, model };
    const json = (await res.json()) as { result?: { image?: string }; success?: boolean; errors?: { message: string }[] };
    if (!json.result?.image) throw new ProviderError("cloudflare", json.errors?.[0]?.message ?? "No image returned", true);
    return { data: Buffer.from(json.result.image, "base64"), mimeType: "image/jpeg", model };
  },
};
