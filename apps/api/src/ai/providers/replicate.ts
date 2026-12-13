import { httpJson, httpRaw } from "../http.js";
import { ProviderError, type BinaryResult, type ProviderContext, type VideoProvider, type VideoRequest } from "../types.js";

interface Prediction { id: string; status: string; output?: string | string[]; error?: string; urls?: { get: string } }

/** Replicate text-to-video / image-to-video (paid; only used when the admin allows paid usage). */
export const replicateVideoProvider: VideoProvider = {
  name: "replicate",
  async generate(req: VideoRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("replicate", "API token not configured", false);
    const model = ctx.model || "minimax/video-01";
    const input: Record<string, unknown> = { prompt: req.prompt };
    if (req.image) input[(ctx.extra?.imageField as string) || "first_frame_image"] = `data:image/png;base64,${req.image.toString("base64")}`;
    let pred = await httpJson<Prediction>("replicate", `https://api.replicate.com/v1/models/${model}/predictions`, {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.apiKey}`, "content-type": "application/json", prefer: "wait=60" },
      body: JSON.stringify({ input }),
    });
    const deadline = Date.now() + 15 * 60_000;
    while (!["succeeded", "failed", "canceled"].includes(pred.status)) {
      if (Date.now() > deadline) throw new ProviderError("replicate", "Timed out waiting for video", true);
      await new Promise((r) => setTimeout(r, 5000));
      pred = await httpJson<Prediction>("replicate", `https://api.replicate.com/v1/predictions/${pred.id}`, {
        headers: { authorization: `Bearer ${ctx.apiKey}` },
      });
    }
    if (pred.status !== "succeeded") throw new ProviderError("replicate", pred.error ?? `Prediction ${pred.status}`, pred.status !== "failed");
    const url = Array.isArray(pred.output) ? pred.output[0] : pred.output;
    if (!url) throw new ProviderError("replicate", "No output URL", true);
    const file = await httpRaw("replicate", url, { timeoutMs: 300_000 });
    return { data: Buffer.from(await file.arrayBuffer()), mimeType: "video/mp4", model };
  },
};
