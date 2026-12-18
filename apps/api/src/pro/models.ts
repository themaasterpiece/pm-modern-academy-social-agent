/**
 * The fal.ai models Pro Studio offers at each step, with list prices (USD, fal.ai model pages, Dec 2026) and the exact
 * input each model expects. The dropdowns in Pro settings show these; any other fal model id can still be typed in
 * ("Other model"), using the price entered by hand.
 */

export type ModelSlot = "image" | "cinematic" | "imageToVideo" | "avatar";

export interface ModelOption {
  id: string;
  label: string;
  /** USD per picture (slot image, at Pro's 2 MP sizes) or per second of video. */
  price: number;
  unit: "image" | "second";
  quality: string;
  /** Seconds each generated clip lasts (video slots). */
  clipSec?: number;
  /** Older default, kept selectable. */
  legacy?: boolean;
}

export const MODEL_CATALOG: Record<ModelSlot, ModelOption[]> = {
  image: [
    { id: "fal-ai/flux-2-pro", label: "FLUX.2 Pro", price: 0.05, unit: "image", quality: "Best photorealism and detail; $0.03 for the first megapixel + $0.015 per extra (about $0.045 for 4:5, $0.06 for 9:16)." },
    { id: "fal-ai/nano-banana-pro", label: "Google Nano Banana Pro (2K)", price: 0.15, unit: "image", quality: "Top quality, best at following long prompts; costly." },
    { id: "fal-ai/nano-banana-2", label: "Google Nano Banana 2 (2K)", price: 0.12, unit: "image", quality: "Very good, follows prompts closely." },
    { id: "fal-ai/flux-2/klein/9b", label: "FLUX.2 klein 9B", price: 0.012, unit: "image", quality: "Good and cheap; less fine detail." },
    { id: "fal-ai/flux-2/klein/4b", label: "FLUX.2 klein 4B", price: 0.01, unit: "image", quality: "Budget: fast and cheap, simpler pictures." },
    { id: "fal-ai/flux/dev", label: "FLUX.1 dev (old default)", price: 0.05, unit: "image", quality: "Older model; $0.025 per megapixel.", legacy: true },
  ],
  cinematic: [
    { id: "fal-ai/kling-video/v3/pro/text-to-video", label: "Kling 3.0 Pro", price: 0.112, unit: "second", clipSec: 5, quality: "Top-tier realism and motion, 1080p. Recommended." },
    { id: "fal-ai/veo3.1", label: "Google Veo 3.1 (1080p)", price: 0.2, unit: "second", clipSec: 6, quality: "Highest quality available; about twice the cost." },
    { id: "fal-ai/veo3.1/fast", label: "Google Veo 3.1 Fast (1080p)", price: 0.1, unit: "second", clipSec: 6, quality: "Very good, a little softer than Veo 3.1." },
    { id: "fal-ai/kling-video/v3/standard/text-to-video", label: "Kling 3.0 Standard", price: 0.084, unit: "second", clipSec: 5, quality: "Good, 720p." },
    { id: "fal-ai/veo3.1/lite", label: "Google Veo 3.1 Lite (1080p)", price: 0.05, unit: "second", clipSec: 6, quality: "Budget: decent, simpler motion." },
  ],
  imageToVideo: [
    { id: "fal-ai/kling-video/v3/pro/image-to-video", label: "Kling 3.0 Pro", price: 0.112, unit: "second", clipSec: 5, quality: "Keeps the art and characters exactly; smooth motion, 1080p. Recommended." },
    { id: "fal-ai/veo3.1/image-to-video", label: "Google Veo 3.1 (1080p)", price: 0.2, unit: "second", clipSec: 6, quality: "Highest quality; about twice the cost." },
    { id: "fal-ai/veo3.1/fast/image-to-video", label: "Google Veo 3.1 Fast (1080p)", price: 0.1, unit: "second", clipSec: 6, quality: "Very good." },
    { id: "fal-ai/kling-video/v3/standard/image-to-video", label: "Kling 3.0 Standard", price: 0.084, unit: "second", clipSec: 5, quality: "Good, 720p." },
    { id: "fal-ai/wan/v2.2-a14b/image-to-video", label: "Wan 2.2 (old default)", price: 0.08, unit: "second", clipSec: 5, quality: "Older open model, 720p, less stable motion.", legacy: true },
  ],
  avatar: [
    { id: "fal-ai/bytedance/omnihuman/v1.5", label: "OmniHuman 1.5 (1080p)", price: 0.16, unit: "second", quality: "Most natural face, head and hand movement, full 1080p. Recommended." },
    { id: "veed/fabric-1.0", label: "VEED Fabric 1.0 (720p)", price: 0.15, unit: "second", quality: "Sharpest lip sync in independent tests; 720p." },
    { id: "fal-ai/kling-video/ai-avatar/v2/pro", label: "Kling AI Avatar 2 Pro", price: 0.115, unit: "second", quality: "Good lip sync, cheaper." },
    { id: "fal-ai/kling-video/ai-avatar/v2/standard", label: "Kling AI Avatar 2 Standard", price: 0.0562, unit: "second", quality: "Budget: acceptable lip sync." },
    { id: "fal-ai/bytedance/omnihuman", label: "OmniHuman 1.0 (old default)", price: 0.14, unit: "second", quality: "Older version.", legacy: true },
  ],
};

/** Quality-first defaults (Ravi, 19 Dec 2026: never compromise on cinematic, animated and avatar quality). */
export const RECOMMENDED: Record<ModelSlot, string> = {
  image: "fal-ai/flux-2-pro",
  cinematic: "fal-ai/kling-video/v3/pro/text-to-video",
  imageToVideo: "fal-ai/kling-video/v3/pro/image-to-video",
  avatar: "fal-ai/bytedance/omnihuman/v1.5",
};

/** Earlier defaults. Settings that still hold one of these move to the recommended model (the old one stays selectable). */
export const OLD_DEFAULTS: Record<ModelSlot, string[]> = {
  image: ["fal-ai/flux/dev"],
  cinematic: ["fal-ai/kling-video/v2.1/standard/text-to-video"], // retired by fal
  imageToVideo: ["fal-ai/wan/v2.2-a14b/image-to-video"],
  avatar: ["fal-ai/bytedance/omnihuman"],
};

export const findModel = (slot: ModelSlot, id: string) => MODEL_CATALOG[slot].find((m) => m.id === id);

/** Seconds per clip for a video model (5 s unless the model only makes 4/6/8 s clips). */
export function clipSeconds(model: string): number {
  for (const slot of ["cinematic", "imageToVideo"] as const) { const m = findModel(slot, model); if (m?.clipSec) return m.clipSec; }
  return /veo/i.test(model) ? 6 : 5;
}

type Size = { width: number; height: number };
const ratioOf = (s: Size) => (s.width * 16 === s.height * 9 ? "9:16" : s.width * 5 === s.height * 4 ? "4:5" : "1:1");

/** fal input for a picture at the given size, in the shape each model family expects. */
export function imageInput(model: string, prompt: string, size: Size): Record<string, unknown> {
  if (/nano-banana/.test(model)) return { prompt, aspect_ratio: ratioOf(size), resolution: "2K", num_images: 1, output_format: "jpeg" };
  if (/flux-2-pro|flux-2\/pro/.test(model)) return { prompt, image_size: size, output_format: "jpeg", safety_tolerance: "2", enable_safety_checker: true };
  return { prompt, image_size: size, num_images: 1, enable_safety_checker: true, output_format: "jpeg" };
}

/** fal input for one text-to-video shot (vertical, no generated sound: Pro adds its own voiceover and music). */
export function textToVideoInput(model: string, prompt: string, negative: string): Record<string, unknown> {
  if (/veo/.test(model)) return { prompt, negative_prompt: negative, aspect_ratio: "9:16", duration: `${clipSeconds(model)}s`, resolution: "1080p", generate_audio: false };
  if (/kling-video\/v3/.test(model)) return { prompt, negative_prompt: negative, aspect_ratio: "9:16", duration: String(clipSeconds(model)), generate_audio: false, cfg_scale: 0.5 };
  return { prompt, negative_prompt: negative, aspect_ratio: "9:16", duration: "5" };
}

/** fal input for animating one picture. */
export function imageToVideoInput(model: string, prompt: string, imageUrl: string, negative: string): Record<string, unknown> {
  if (/veo/.test(model)) return { prompt, image_url: imageUrl, negative_prompt: negative, aspect_ratio: "9:16", duration: `${clipSeconds(model)}s`, resolution: "1080p", generate_audio: false };
  if (/kling-video\/v3/.test(model)) return { prompt, start_image_url: imageUrl, negative_prompt: negative, duration: String(clipSeconds(model)), generate_audio: false, cfg_scale: 0.5 };
  if (/wan/.test(model)) return { prompt, image_url: imageUrl, negative_prompt: negative, aspect_ratio: "9:16", resolution: "720p" };
  return { prompt, image_url: imageUrl, negative_prompt: negative, aspect_ratio: "9:16" };
}

/** fal input for the talking presenter. OmniHuman 1.5 makes 1080p only for voiceovers under 30 seconds. */
export function avatarInput(model: string, imageUrl: string, audioUrl: string, voiceSec: number): Record<string, unknown> {
  if (/omnihuman\/v1\.5/.test(model)) return { image_url: imageUrl, audio_url: audioUrl, resolution: voiceSec > 0 && voiceSec < 29.5 ? "1080p" : "720p" };
  if (/fabric/.test(model)) return { image_url: imageUrl, audio_url: audioUrl, resolution: "720p" };
  if (/ai-avatar/.test(model)) return { image_url: imageUrl, audio_url: audioUrl, prompt: "A friendly teacher speaking warmly to camera, natural head and hand movement." };
  return { image_url: imageUrl, audio_url: audioUrl };
}

/** Cost text for a dropdown: per picture, or per second and per minute of video. */
export function priceText(m: Pick<ModelOption, "price" | "unit">): string {
  if (m.unit === "image") return `$${m.price.toFixed(3).replace(/0$/, "")} a picture`;
  return `$${m.price.toFixed(3).replace(/0$/, "")}/s · $${(m.price * 60).toFixed(2)} a minute`;
}
