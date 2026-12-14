import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { getSettings, updateSettings, type Settings } from "../lib/settings.js";
import { randomToken, mask } from "../lib/crypto.js";
import { enqueueSystem } from "../jobs/queues.js";
import { TASKS } from "../jobs/automation.js";
import { badRequest } from "../lib/errors.js";
import { postingHoursLabel } from "../lib/time.js";
import { idParam, parse } from "./_util.js";

const FORMATS = ["IMAGE", "CAROUSEL", "REEL", "STORY"] as const;
const PLATFORMS = ["FACEBOOK", "INSTAGRAM"] as const;
const CATEGORIES = ["PARENT_EDUCATION", "SCHOOL_LIFE", "PARENT_TRUST", "ADMISSIONS", "LOCAL", "ACADEMIC", "ACHIEVEMENT", "BRAND"] as const;

// 5-field cron: minute hour day month weekday. Kept simple; BullMQ validates fully when syncing.
const cron = z.string().trim().regex(/^(\S+\s+){4}\S+$/, "Expected a 5-field cron expression");

const postingRule = z.object({
  name: z.string().trim().min(2).max(120),
  enabled: z.boolean().default(true),
  daysOfWeek: z.array(z.number().int().min(1).max(7)).min(1),
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:mm (IST)"),
  formats: z.array(z.enum(FORMATS)).min(1),
  platforms: z.array(z.enum(PLATFORMS)).min(1),
  categories: z.array(z.enum(CATEGORIES)).default([]),
  maxPerDay: z.number().int().min(1).max(5).default(1),
  validFrom: z.string().datetime({ offset: true }).nullable().optional(),
  validUntil: z.string().datetime({ offset: true }).nullable().optional(),
  campaignId: z.string().nullable().optional(),
  priority: z.number().int().min(-100).max(100).default(0),
});

const mixSchema = z.object(Object.fromEntries(CATEGORIES.map((c) => [c, z.number().min(0).max(100)])) as Record<(typeof CATEGORIES)[number], z.ZodNumber>);

const settingsPatch = z.object({
  operatingMode: z.enum(["autonomous", "approval"]),
  categoryMix: mixSchema,
  admissionSeasonBoost: z.number().min(1).max(3),
  admissionSeasonMonths: z.array(z.number().int().min(1).max(12)),
  autoAdjustMix: z.boolean(),
  generateAheadHours: z.number().int().min(6).max(24 * 14),
  planAheadDays: z.number().int().min(3).max(60),
  missedGraceMinutes: z.number().int().min(15).max(24 * 60),
  maxPublishAttempts: z.number().int().min(1).max(12),
  defaultLanguageMix: z.object({ en: z.number().min(0).max(100), hi: z.number().min(0).max(100), hinglish: z.number().min(0).max(100) }),
  maxHashtags: z.object({ FACEBOOK: z.number().int().min(0).max(10), INSTAGRAM: z.number().int().min(0).max(30) }),
  requireApprovalForAdmissions: z.boolean(),
  storiesPerWeek: z.number().int().min(0).max(21),
  reelsPerWeek: z.number().int().min(0).max(14),
  visualSource: z.enum(["stock_first", "ai_first"]),
  fbWhatsappButton: z.boolean(),
  postingHours: z.object({ start: z.number().int().min(0).max(23), end: z.number().int().min(1).max(24) }).refine((h) => h.end > h.start, "End must be after start"),
  defaultLinkUrl: z.string().url().nullable(),
}).partial().strict();

/** Settings returned to the browser: the webhook secret is masked. */
function publicSettings(s: Settings) {
  return { ...s, enquiryWebhookToken: mask(s.enquiryWebhookToken), enquiryWebhookEnabled: !!s.enquiryWebhookToken };
}

export async function automationRoutes(app: FastifyInstance) {
  // ---- Settings (STOP / resume live in /api/publishing so they are audited in one place) ----
  app.get("/settings", { preHandler: requireAuth() }, async () => publicSettings(await getSettings()));

  app.put("/settings", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const patch = parse(settingsPatch, req.body);
    if (patch.categoryMix) {
      const total = Object.values(patch.categoryMix).reduce((a, b) => a + b, 0);
      if (total <= 0) throw badRequest("Category mix must add up to more than 0");
    }
    if (patch.defaultLanguageMix) {
      const t = patch.defaultLanguageMix.en + patch.defaultLanguageMix.hi + patch.defaultLanguageMix.hinglish;
      if (t <= 0) throw badRequest("Language mix must add up to more than 0");
    }
    const before = await getSettings();
    const next = await updateSettings(patch, req.user!.id);
    const changed = Object.keys(patch).filter((k) => JSON.stringify((before as unknown as Record<string, unknown>)[k]) !== JSON.stringify((next as unknown as Record<string, unknown>)[k]));
    await audit({ userId: req.user!.id, action: "settings.updated", entityType: "settings", details: { changed, operatingMode: patch.operatingMode }, ip: req.ip });
    return publicSettings(next);
  });

  /** Generates (or rotates) the enquiry webhook secret. The full value is shown once. */
  app.post("/settings/enquiry-webhook-token", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const token = randomToken(24);
    await updateSettings({ enquiryWebhookToken: token }, req.user!.id);
    await audit({ userId: req.user!.id, action: "settings.enquiry_webhook_rotated", ip: req.ip });
    return { token, note: "Copy this now; it will not be shown again. Send it as the x-webhook-token header." };
  });
  app.delete("/settings/enquiry-webhook-token", { preHandler: requireAuth("settings:edit") }, async (req) => {
    await updateSettings({ enquiryWebhookToken: null }, req.user!.id);
    await audit({ userId: req.user!.id, action: "settings.enquiry_webhook_disabled", ip: req.ip });
    return { ok: true };
  });

  // ---- Automation rules (cron tasks) ----
  app.get("/automation/rules", { preHandler: requireAuth() }, async () => {
    const rules = await prisma.automationRule.findMany({ orderBy: { key: "asc" } });
    return rules.map((r) => ({ ...r, runnable: r.key in TASKS }));
  });

  app.patch("/automation/rules/:id", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ enabled: z.boolean(), cron, config: z.record(z.string(), z.unknown()).nullable() }).partial().strict(), req.body);
    const rule = await prisma.automationRule.update({ where: { id }, data: { ...b, config: b.config === null ? undefined : (b.config as object | undefined) } });
    await enqueueSystem("sync_schedules").catch(() => undefined);
    await audit({ userId: req.user!.id, action: "automation.rule_updated", entityType: "automation_rule", entityId: id, details: b });
    return rule;
  });

  app.post("/automation/rules/:id/run", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const rule = await prisma.automationRule.findUniqueOrThrow({ where: { id } });
    if (!(rule.key in TASKS)) throw badRequest(`Rule ${rule.key} cannot be run manually`);
    await enqueueSystem(rule.key, { manual: true });
    await audit({ userId: req.user!.id, action: "automation.rule_run", entityType: "automation_rule", entityId: id, details: { key: rule.key } });
    return { queued: true, key: rule.key };
  });

  // ---- Posting rules (when and what to post) ----
  app.get("/posting-rules", { preHandler: requireAuth() }, async () => prisma.postingRule.findMany({ orderBy: [{ priority: "desc" }, { timeOfDay: "asc" }] }));

  app.post("/posting-rules", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const b = parse(postingRule, req.body);
    await assertRuleHours(b.timeOfDay);
    const r = await prisma.postingRule.create({ data: { ...b, validFrom: b.validFrom ? new Date(b.validFrom) : null, validUntil: b.validUntil ? new Date(b.validUntil) : null } });
    await audit({ userId: req.user!.id, action: "posting_rule.created", entityType: "posting_rule", entityId: r.id });
    return r;
  });

  app.patch("/posting-rules/:id", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(postingRule.partial(), req.body);
    if (b.timeOfDay) await assertRuleHours(b.timeOfDay);
    const r = await prisma.postingRule.update({
      where: { id },
      data: {
        ...b,
        ...(b.validFrom !== undefined ? { validFrom: b.validFrom ? new Date(b.validFrom) : null } : {}),
        ...(b.validUntil !== undefined ? { validUntil: b.validUntil ? new Date(b.validUntil) : null } : {}),
      },
    });
    await audit({ userId: req.user!.id, action: "posting_rule.updated", entityType: "posting_rule", entityId: id });
    return r;
  });

  app.delete("/posting-rules/:id", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await prisma.postingRule.delete({ where: { id } });
    await audit({ userId: req.user!.id, action: "posting_rule.deleted", entityType: "posting_rule", entityId: id });
    return { ok: true };
  });
}

async function assertRuleHours(hhmm: string) {
  const { start, end } = (await getSettings()).postingHours;
  const [h, m] = hhmm.split(":").map(Number);
  const mins = h * 60 + m;
  if (mins < start * 60 || mins > end * 60) throw badRequest(`Posting times must be from ${postingHoursLabel({ start, end })} IST`);
}
