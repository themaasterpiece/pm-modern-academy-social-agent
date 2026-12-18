import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId } from "../lib/tenant.js";
import { AppError } from "../lib/errors.js";
import type { FastifyRequest } from "fastify";

/** The six Pro formats. */
export const PRO_FORMATS = ["avatar_reel", "animated_reel", "cinematic_reel", "photo_carousel_reel", "carousel", "photo_post"] as const;
export type ProFormat = (typeof PRO_FORMATS)[number];
export const isReel = (f: ProFormat) => f.endsWith("_reel");

export const FORMAT_INFO: Record<ProFormat, { label: string; aspect: "9:16" | "4:5"; description: string }> = {
  avatar_reel: { label: "Avatar Reel", aspect: "9:16", description: "Your presenter speaks to camera (lip-synced from the Brand Kit portrait)." },
  animated_reel: { label: "Animated Reel", aspect: "9:16", description: "A short illustrated story with one consistent art style and characters." },
  cinematic_reel: { label: "Cinematic Reel", aspect: "9:16", description: "Three high-impact photorealistic video shots." },
  photo_carousel_reel: { label: "Photo montage Reel", aspect: "9:16", description: "Photos with slow pan and zoom, voiceover and subtitles." },
  carousel: { label: "Carousel", aspect: "4:5", description: "4 to 6 swipeable slides." },
  photo_post: { label: "Photo post", aspect: "4:5", description: "One high-impact picture with headline." },
};

/** fal.ai model used at each step. Any fal model id can be set in Pro settings. */
export const DEFAULT_MODELS = {
  image: "fal-ai/flux/dev",
  cinematic: "fal-ai/kling-video/v2.1/standard/text-to-video",
  imageToVideo: "fal-ai/wan/v2.2-a14b/image-to-video",
  avatar: "fal-ai/bytedance/omnihuman",
};

/** List prices in USD (fal.ai price page, Dec 2026); editable in Pro settings because fal changes them. */
export const DEFAULT_PRICES = {
  imageEach: 0.025, // FLUX dev per image
  cinematicPerSec: 0.056, // Kling 2.1 standard ≈ $0.28 per 5 s clip
  imageToVideoPerSec: 0.08, // Wan 2.2 image-to-video
  avatarPerSec: 0.14, // OmniHuman
};

export interface ProSettings {
  models: typeof DEFAULT_MODELS;
  prices: typeof DEFAULT_PRICES;
  /** Media Library id of the presenter's portrait, and whether written consent is on file. */
  presenterMediaId: string | null;
  presenterConsent: boolean;
  presenterName: string;
  voiceEn: string;
  voiceHi: string;
  subtitles: boolean;
  watermark: boolean;
  /** 0–1: background music level under the voice (music = Media Library audio tagged "music"). */
  musicVolume: number;
}

export const DEFAULT_PRO: ProSettings = {
  models: DEFAULT_MODELS, prices: DEFAULT_PRICES, presenterMediaId: null, presenterConsent: false, presenterName: "",
  voiceEn: "en-IN-NeerjaNeural", voiceHi: "hi-IN-SwaraNeural", subtitles: true, watermark: true, musicVolume: 0.18,
};

const key = () => `pro:${currentOrgId()}`;

export async function getProSettings(): Promise<ProSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: key() } });
  const v = (row?.value as Partial<ProSettings> | undefined) ?? {};
  return { ...DEFAULT_PRO, ...v, models: { ...DEFAULT_MODELS, ...(v.models ?? {}) }, prices: { ...DEFAULT_PRICES, ...(v.prices ?? {}) } };
}

export async function updateProSettings(patch: Partial<ProSettings>, userId?: string): Promise<ProSettings> {
  const cur = await getProSettings();
  const next = { ...cur, ...patch, models: { ...cur.models, ...(patch.models ?? {}) }, prices: { ...cur.prices, ...(patch.prices ?? {}) } };
  await prisma.systemSetting.upsert({ where: { key: key() }, create: { key: key(), value: next as object, updatedBy: userId }, update: { value: next as object, updatedBy: userId } });
  return next;
}

/** Whether the current organization has the Pro plan (and it has not ended). */
export async function proStatus(orgId = currentOrgId()): Promise<{ active: boolean; plan: string; proUntil: Date | null; price: number | null }> {
  const o = await prismaBase.organization.findUnique({ where: { id: orgId }, select: { plan: true, proUntil: true, proPriceMonthly: true } });
  const active = o?.plan === "pro" && (!o.proUntil || o.proUntil > new Date());
  return { active, plan: o?.plan ?? "basic", proUntil: o?.proUntil ?? null, price: o?.proPriceMonthly ?? null };
}

/** Route guard: Pro features need the Pro plan (the platform owner always has access). */
export function requirePro() {
  return async (req: FastifyRequest) => {
    if (req.sessionUser?.isSuperAdmin) return;
    if (!(await proStatus()).active) throw new AppError(402, "pro_required", "This is a Pro feature. Ask the platform administrator to upgrade your organization to Pro.");
  };
}

/** Rough cost of one job before anything is generated, shown on the Generate button. */
export function estimateCost(format: ProFormat, prices = DEFAULT_PRICES, opts: { scenes?: number; seconds?: number; slides?: number } = {}): number {
  const scenes = opts.scenes ?? 3;
  const r = (n: number) => Math.round(n * 100) / 100;
  switch (format) {
    case "photo_post": return r(prices.imageEach);
    case "carousel": return r((opts.slides ?? 5) * prices.imageEach);
    case "photo_carousel_reel": return r((opts.slides ?? 6) * prices.imageEach);
    case "cinematic_reel": return r(scenes * 5 * prices.cinematicPerSec);
    case "animated_reel": return r(scenes * prices.imageEach + scenes * 5 * prices.imageToVideoPerSec);
    case "avatar_reel": return r((opts.seconds ?? 20) * prices.avatarPerSec);
  }
}
