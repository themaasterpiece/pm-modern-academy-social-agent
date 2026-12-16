import { prisma } from "./db.js";
import { currentOrgId } from "./tenant.js";

export type OperatingMode = "autonomous" | "approval";

export interface CategoryMix {
  PARENT_EDUCATION: number;
  SCHOOL_LIFE: number;
  PARENT_TRUST: number;
  ADMISSIONS: number;
  LOCAL: number;
  ACADEMIC: number;
  ACHIEVEMENT: number;
  BRAND: number;
}

export interface Settings {
  publishingStopped: boolean;
  publishingStoppedReason: string | null;
  operatingMode: OperatingMode;
  /** Base mix, percent. Spec: 25% education/parenting, 20% school life, 20% trust, 20% admissions, 15% engagement/local/seasonal. */
  categoryMix: CategoryMix;
  /** Extra weight given to admissions during admission season (multiplier). */
  admissionSeasonBoost: number;
  admissionSeasonMonths: number[]; // 1..12
  autoAdjustMix: boolean;
  generateAheadHours: number;
  planAheadDays: number;
  missedGraceMinutes: number;
  maxPublishAttempts: number;
  defaultLanguageMix: { en: number; hi: number; hinglish: number };
  maxHashtags: { FACEBOOK: number; INSTAGRAM: number };
  requireApprovalForAdmissions: boolean;
  storiesPerWeek: number;
  reelsPerWeek: number;
  /** Shared secret for POST /api/public/enquiry (website / form webhooks). Null = webhook disabled. */
  enquiryWebhookToken: string | null;
  /** Default campaign link used in Facebook captions (school website / admission form). */
  defaultLinkUrl: string | null;
  /**
   * Where photo backgrounds come from when no approved school photo matches:
   * stock_first = licensed real photos/footage (Pexels/Pixabay) before AI images; ai_first = AI images first.
   * Either way the free built-in illustration is the last resort, and the creative is marked "Representative image".
   */
  visualSource: "stock_first" | "ai_first";
  /**
   * Facebook image and carousel posts go out as posts with a "WhatsApp" button (Meta's WHATSAPP_MESSAGE call to
   * action), so a tap on the button or the picture opens a chat with the Page's linked WhatsApp number.
   * Needs WhatsApp linked to the Facebook Page. Reels and Stories can't carry the button.
   */
  fbWhatsappButton: boolean;
  /** Posting hours (IST, 24 h clock). Nothing is published outside start:00–end:00; a post due earlier waits for the next opening. */
  postingHours: { start: number; end: number };
}

export const DEFAULT_SETTINGS: Settings = {
  fbWhatsappButton: true,
  postingHours: { start: 7, end: 21 },
  publishingStopped: false,
  publishingStoppedReason: null,
  operatingMode: "approval",
  // Groups from the brief: education+parenting 25 (PARENT_EDUCATION 15 + ACADEMIC 10), school life 20,
  // trust 20 (PARENT_TRUST 15 + BRAND 5), admissions 20, engagement/local/seasonal 15 (LOCAL 10 + ACHIEVEMENT 5).
  categoryMix: {
    PARENT_EDUCATION: 15,
    ACADEMIC: 10,
    SCHOOL_LIFE: 20,
    PARENT_TRUST: 15,
    BRAND: 5,
    ADMISSIONS: 20,
    LOCAL: 10,
    ACHIEVEMENT: 5,
  },
  admissionSeasonBoost: 1.5,
  admissionSeasonMonths: [12, 1, 2, 3, 4],
  autoAdjustMix: true,
  generateAheadHours: 48,
  planAheadDays: 14,
  missedGraceMinutes: 180,
  maxPublishAttempts: 6,
  defaultLanguageMix: { en: 60, hinglish: 25, hi: 15 },
  maxHashtags: { FACEBOOK: 3, INSTAGRAM: 8 },
  requireApprovalForAdmissions: false,
  storiesPerWeek: 4,
  reelsPerWeek: 4,
  enquiryWebhookToken: null,
  defaultLinkUrl: null,
  visualSource: "stock_first",
};

/** Settings are stored per organization. */
const key = () => `settings:${currentOrgId()}`;

export async function getSettings(): Promise<Settings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: key() } });
  return { ...DEFAULT_SETTINGS, ...((row?.value as Partial<Settings>) ?? {}) };
}

export async function updateSettings(patch: Partial<Settings>, userId?: string): Promise<Settings> {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await prisma.systemSetting.upsert({
    where: { key: key() },
    create: { key: key(), value: next as object, updatedBy: userId },
    update: { value: next as object, updatedBy: userId },
  });
  return next;
}

export async function isPublishingStopped(): Promise<boolean> {
  return (await getSettings()).publishingStopped;
}
