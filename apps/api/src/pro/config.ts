import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId } from "../lib/tenant.js";
import { AppError } from "../lib/errors.js";
import type { FastifyRequest } from "fastify";
import { MODEL_CATALOG, OLD_DEFAULTS, RECOMMENDED, clipSeconds, findModel, type ModelSlot } from "./models.js";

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

/** fal.ai model used at each step (quality-first defaults; choices and prices in models.ts). Any fal model id can be set in Pro settings. */
export const DEFAULT_MODELS = { ...RECOMMENDED };

/** USD list prices of the default models; a model from the list always uses its own list price (models.ts). */
export const DEFAULT_PRICES = {
  imageEach: findModel("image", RECOMMENDED.image)!.price,
  cinematicPerSec: findModel("cinematic", RECOMMENDED.cinematic)!.price,
  imageToVideoPerSec: findModel("imageToVideo", RECOMMENDED.imageToVideo)!.price,
  avatarPerSec: findModel("avatar", RECOMMENDED.avatar)!.price,
};

const PRICE_KEY: Record<ModelSlot, keyof typeof DEFAULT_PRICES> = { image: "imageEach", cinematic: "cinematicPerSec", imageToVideo: "imageToVideoPerSec", avatar: "avatarPerSec" };

/** Moves settings off retired/old default models, and takes each listed model's own price (typed prices apply only to "Other" models). */
export function normaliseModels(models: typeof DEFAULT_MODELS, prices: typeof DEFAULT_PRICES) {
  const m = { ...models };
  const p = { ...prices };
  for (const slot of Object.keys(MODEL_CATALOG) as ModelSlot[]) {
    if (!m[slot] || OLD_DEFAULTS[slot].includes(m[slot])) m[slot] = RECOMMENDED[slot];
    const known = findModel(slot, m[slot]);
    if (known) p[PRICE_KEY[slot]] = known.price;
  }
  return { models: m, prices: p };
}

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
  /** Editors/viewers the owner allowed to use Pro Studio (owners and admins always can). */
  allowedUserIds: string[];
  /** Automatic Pro posts: planned into the calendar every few days within a monthly budget. */
  autoPlan: AutoPlan;
  /** Voiceover: "auto" = Sarvam Bulbul when its key is set up (best Indian voices), otherwise Azure. */
  voiceProvider: "auto" | "sarvam" | "azure";
  sarvamModel: string;
  sarvamVoiceEn: string;
  sarvamVoiceHi: string;
  /** Use the school's own campus photos where a scene is about the school itself (building, classroom, lab, grounds). */
  campusPhotos: boolean;
}

export interface AutoPlan {
  enabled: boolean;
  postsPerMonth: number;
  /** USD for automatic Pro posts per calendar month (estimates while planning, real spend when starting). */
  monthlyBudgetUsd: number;
  /** Days between Pro posts; alternates through the list (3, 4, 3, 4 …). */
  gapDays: number[];
  /** Time of day in IST, inside posting hours. */
  time: string;
  channels: ("FACEBOOK" | "INSTAGRAM")[];
  formats: ProFormat[];
}

export const DEFAULT_AUTOPLAN: AutoPlan = {
  enabled: false, postsPerMonth: 6, monthlyBudgetUsd: 10, gapDays: [3, 4], time: "17:30", channels: ["FACEBOOK", "INSTAGRAM"],
  formats: ["photo_carousel_reel", "carousel", "cinematic_reel", "photo_post", "animated_reel", "avatar_reel"],
};

export const DEFAULT_PRO: ProSettings = {
  models: DEFAULT_MODELS, prices: DEFAULT_PRICES, presenterMediaId: null, presenterConsent: false, presenterName: "",
  voiceEn: "en-IN-NeerjaNeural", voiceHi: "hi-IN-SwaraNeural", subtitles: true, watermark: true, musicVolume: 0.18, allowedUserIds: [], autoPlan: DEFAULT_AUTOPLAN,
  voiceProvider: "auto", sarvamModel: "bulbul:v4-flash", sarvamVoiceEn: "ritu_en_reels", sarvamVoiceHi: "ritu_hi_reels", campusPhotos: true,
};

const key = () => `pro:${currentOrgId()}`;

export async function getProSettings(): Promise<ProSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: key() } });
  const v = (row?.value as Partial<ProSettings> | undefined) ?? {};
  const { models, prices } = normaliseModels({ ...DEFAULT_MODELS, ...(v.models ?? {}) }, { ...DEFAULT_PRICES, ...(v.prices ?? {}) });
  return { ...DEFAULT_PRO, ...v, models, prices, autoPlan: { ...DEFAULT_AUTOPLAN, ...(v.autoPlan ?? {}) } };
}

export async function updateProSettings(patch: Partial<ProSettings>, userId?: string): Promise<ProSettings> {
  const cur = await getProSettings();
  const norm = normaliseModels({ ...cur.models, ...(patch.models ?? {}) }, { ...cur.prices, ...(patch.prices ?? {}) });
  const next = { ...cur, ...patch, ...norm, autoPlan: { ...cur.autoPlan, ...(patch.autoPlan ?? {}) } };
  await prisma.systemSetting.upsert({ where: { key: key() }, create: { key: key(), value: next as object, updatedBy: userId }, update: { value: next as object, updatedBy: userId } });
  return next;
}

/**
 * Whether the current organization has Pro right now. The platform owner switches Pro on per organization; it is
 * active only while its Pro end date has not passed AND the organization itself is active and within its paid period.
 */
export async function proStatus(orgId = currentOrgId(), now = new Date()): Promise<{ active: boolean; plan: string; proUntil: Date | null; price: number | null; reason: string | null }> {
  const o = await prismaBase.organization.findUnique({ where: { id: orgId }, select: { plan: true, proUntil: true, proPriceMonthly: true, status: true, expiresAt: true } });
  let reason: string | null = null;
  if (!o || o.plan !== "pro") reason = "not_subscribed";
  else if (o.proUntil && o.proUntil <= now) reason = "pro_ended";
  else if (o.status !== "active") reason = "org_paused";
  else if (o.expiresAt && o.expiresAt <= now) reason = "org_expired";
  return { active: !reason, plan: o?.plan ?? "basic", proUntil: o?.proUntil ?? null, price: o?.proPriceMonthly ?? null, reason };
}

/** Route guard: Pro features need the Pro plan (the platform owner always has access). */
export function requirePro() {
  return async (req: FastifyRequest) => {
    if (req.sessionUser?.isSuperAdmin) return;
    const st = await proStatus();
    if (!st.active) {
      const msg = st.reason === "pro_ended" ? "Your Pro subscription has ended. Contact the platform administrator to renew it."
        : st.reason === "org_expired" ? "Your account has expired, so Pro is off. Contact the platform administrator to renew."
        : "This is a Pro feature. Ask the platform administrator to upgrade your organization to Pro.";
      throw new AppError(402, "pro_required", msg);
    }
  };
}

/** Whether this user may use Pro Studio in the current organization: owners/admins always, others if the owner allowed them. */
export async function userMayUsePro(user: { id: string; role: string; isSuperAdmin?: boolean } | undefined): Promise<boolean> {
  if (!user) return false;
  if (user.isSuperAdmin || user.role === "OWNER" || user.role === "ADMIN") return true;
  if (user.role === "UPLOADER" || user.role === "VIEWER") return false;
  return (await getProSettings()).allowedUserIds.includes(user.id);
}

/** Route guard for making Pro jobs: the organization has Pro, and this user is allowed to use it. */
export function requireProUser() {
  const plan = requirePro();
  return async (req: FastifyRequest) => {
    await plan(req);
    if (!(await userMayUsePro({ ...req.user!, isSuperAdmin: req.sessionUser?.isSuperAdmin }))) {
      throw new AppError(403, "pro_not_allowed", "Your organization's owner has not given you access to Pro Studio. Ask them to allow you in Pro Studio → Subscription & access.");
    }
  };
}

/** Rough cost of one job before anything is generated, shown on the Generate button. */
export function estimateCost(format: ProFormat, prices = DEFAULT_PRICES, opts: { scenes?: number; seconds?: number; slides?: number; models?: typeof DEFAULT_MODELS } = {}): number {
  const scenes = opts.scenes ?? 3;
  const models = opts.models ?? DEFAULT_MODELS;
  const r = (n: number) => Math.round(n * 100) / 100;
  switch (format) {
    case "photo_post": return r(prices.imageEach);
    case "carousel": return r((opts.slides ?? 5) * prices.imageEach);
    case "photo_carousel_reel": return r((opts.slides ?? 6) * prices.imageEach);
    case "cinematic_reel": return r(scenes * clipSeconds(models.cinematic) * prices.cinematicPerSec);
    case "animated_reel": return r(scenes * prices.imageEach + scenes * clipSeconds(models.imageToVideo) * prices.imageToVideoPerSec);
    case "avatar_reel": return r((opts.seconds ?? 20) * prices.avatarPerSec);
  }
}
