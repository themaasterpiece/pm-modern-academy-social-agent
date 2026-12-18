import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { AppError, badRequest } from "../lib/errors.js";
import { publicUrl } from "../lib/storage.js";
import { istNow } from "../lib/time.js";
import { enqueueSystem } from "../jobs/queues.js";
import { PROVIDER_CATALOG } from "../ai/catalog.js";
import { idParam, parse } from "./_util.js";
import { estimateCost, FORMAT_INFO, getProSettings, PRO_FORMATS, proStatus, requirePro, requireProUser, updateProSettings, userMayUsePro } from "../pro/config.js";
import { currentOrgId, DEFAULT_ORG_ID, withOrg } from "../lib/tenant.js";
import { notify } from "../notify/index.js";
import { env } from "../config/env.js";
import { falKey, verifyFalWebhook } from "../pro/fal.js";
import { handleFalWebhook, startProJob } from "../pro/pipeline.js";
import { validateForMeta } from "../pro/validator.js";
import { approvePlan, clearPlannedProPosts, monthPlan, planProMonth, planProPosts, redoPlanItem, removePlanItem } from "../pro/autoPlan.js";
import { getSettings } from "../lib/settings.js";
import { MODEL_CATALOG, RECOMMENDED, priceText } from "../pro/models.js";

const FORMAT = z.enum(PRO_FORMATS);

/** Sarvam Bulbul v4 Flash voices offered in Pro settings (any other speaker id can be typed). */
const SARVAM_VOICES = {
  en: [["ritu_en_reels", "Ritu, Reels style"], ["ritu_en_edtech", "Ritu, education"], ["ishita_en_social", "Ishita, social"], ["aparna_en_edtech", "Aparna, education"], ["kalpit_en_edtech", "Kalpit, education"], ["shubh_en_narration", "Shubh, narration"]],
  hi: [["ritu_hi_reels", "Ritu, Reels style"], ["ritu_hi_edtech", "Ritu, education"], ["ishita_hi_edtech", "Ishita, education"], ["kavya_hi_conversational", "Kavya, conversational"], ["aditya_hi_conversational", "Aditya, conversational"], ["anand_hi_documentary", "Anand, documentary"]],
};
const PLATFORM = z.enum(["FACEBOOK", "INSTAGRAM"]);

const settingsBody = z.object({
  models: z.object({ image: z.string().max(120), cinematic: z.string().max(120), imageToVideo: z.string().max(120), avatar: z.string().max(120) }).partial().optional(),
  prices: z.object({ imageEach: z.number().min(0).max(100), cinematicPerSec: z.number().min(0).max(100), imageToVideoPerSec: z.number().min(0).max(100), avatarPerSec: z.number().min(0).max(100) }).partial().optional(),
  presenterMediaId: z.string().max(60).nullable().optional(),
  presenterConsent: z.boolean().optional(),
  presenterName: z.string().max(120).optional(),
  voiceEn: z.string().max(80).optional(),
  voiceHi: z.string().max(80).optional(),
  subtitles: z.boolean().optional(),
  watermark: z.boolean().optional(),
  musicVolume: z.number().min(0).max(1).optional(),
  voiceProvider: z.enum(["auto", "sarvam", "azure"]).optional(),
  sarvamModel: z.enum(["bulbul:v4-flash", "bulbul:v3"]).optional(),
  sarvamVoiceEn: z.string().max(80).optional(),
  sarvamVoiceHi: z.string().max(80).optional(),
  campusPhotos: z.boolean().optional(),
  autoPlan: z.object({
    enabled: z.boolean(), postsPerMonth: z.number().int().min(1).max(15), monthlyBudgetUsd: z.number().min(0).max(10000),
    gapDays: z.array(z.number().int().min(1).max(14)).min(1).max(7), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 17:30"),
    channels: z.array(PLATFORM).min(1), formats: z.array(FORMAT).min(1),
  }).partial().optional(),
});

const FAL_PROVIDERS = ["fal_image", "fal_video", "fal"];

/** Month-to-date fal.ai spend (from usage rows) and job counts for the Pro providers page. */
async function spend() {
  const since = istNow().startOf("month").toJSDate();
  const rows = await prisma.aiUsage.groupBy({ by: ["model"], where: { providerName: "fal", success: true, createdAt: { gte: since } }, _sum: { costUsd: true }, _count: { _all: true } });
  const jobs = await prisma.proJob.groupBy({ by: ["status"], where: { createdAt: { gte: since } }, _count: { _all: true } });
  const total = rows.reduce((a, r) => a + (r._sum.costUsd ?? 0), 0);
  return {
    monthUsd: Math.round(total * 100) / 100,
    byModel: rows.map((r) => ({ model: r.model, usd: Math.round((r._sum.costUsd ?? 0) * 100) / 100, calls: r._count._all })),
    jobs: Object.fromEntries(jobs.map((j) => [j.status, j._count._all])),
  };
}

async function jobView(id: string) {
  const job = await prisma.proJob.findUnique({ where: { id }, include: { tasks: { orderBy: [{ sceneIndex: "asc" }, { createdAt: "asc" }] } } });
  if (!job) throw new AppError(404, "not_found", "Job not found");
  const mediaIds = [...job.tasks.map((t) => t.mediaId), ...((job.outputs as { mediaId: string }[] | null) ?? []).map((o) => o.mediaId)].filter((x): x is string => !!x);
  const media = mediaIds.length ? await prisma.mediaAsset.findMany({ where: { id: { in: mediaIds } } }) : [];
  const url = (mid: string | null) => { const m = media.find((x) => x.id === mid); return m ? publicUrl(m) : null; };
  const post = job.postId ? await prisma.contentPost.findUnique({ where: { id: job.postId }, include: { media: { include: { media: true }, orderBy: { position: "asc" } } } }) : null;
  return {
    ...job,
    tasks: job.tasks.map((t) => ({ id: t.id, kind: t.kind, sceneIndex: t.sceneIndex, model: t.model, state: t.state, attempts: t.attempts, error: t.error, costUsd: t.costUsd, mediaUrl: url(t.mediaId), submittedAt: t.submittedAt, finishedAt: t.finishedAt })),
    outputs: ((job.outputs as { mediaId: string; kind: string }[] | null) ?? []).map((o) => ({ ...o, url: url(o.mediaId) })),
    post: post && {
      id: post.id, status: post.status, title: post.title, format: post.format, platforms: post.platforms, captionFacebook: post.captionFacebook, captionInstagram: post.captionInstagram,
      hashtags: post.hashtags, firstComment: post.firstComment, altText: post.altText, scheduledAt: post.scheduledAt, safetyStatus: post.safetyStatus, safetyNotes: post.safetyNotes,
      media: post.media.map((m) => ({ id: m.media.id, kind: m.media.kind, url: publicUrl(m.media), width: m.media.width, height: m.media.height, durationSec: m.media.durationSec })),
    },
  };
}

export async function proRoutes(app: FastifyInstance) {
  /** Plan, prices and whether the pieces Pro needs are set up. Open to every signed-in user (drives the menu lock). */
  app.get("/status", { preHandler: requireAuth() }, async (req) => {
    const [plan, pro, key, voice] = await Promise.all([
      proStatus(), getProSettings(), falKey(),
      prisma.aiProviderConfig.findFirst({ where: { provider: "azure_tts", enabled: true, encryptedApiKey: { not: null } }, select: { id: true } }),
    ]);
    const request = await prisma.systemSetting.findUnique({ where: { key: `proRequest:${currentOrgId()}` } });
    return {
      ...plan,
      canUse: await userMayUsePro({ ...req.user!, isSuperAdmin: req.sessionUser?.isSuperAdmin }),
      requested: (request?.value as { at?: string } | undefined)?.at ?? null,
      formats: PRO_FORMATS.map((f) => ({ id: f, ...FORMAT_INFO[f], estimateUsd: estimateCost(f, pro.prices, { models: pro.models }) })),
      ready: { fal: !!key, falCapUsd: key?.monthlyCapUsd ?? null, voice: !!voice, presenter: !!pro.presenterMediaId && pro.presenterConsent },
    };
  });

  const withPortrait = async <T extends { presenterMediaId: string | null }>(st: T) => {
    const m = st.presenterMediaId ? await prisma.mediaAsset.findUnique({ where: { id: st.presenterMediaId } }) : null;
    const sarvam = await prisma.aiProviderConfig.count({ where: { provider: "sarvam", enabled: true, encryptedApiKey: { not: null }, allowPaid: true } });
    const modelCatalog = Object.fromEntries(Object.entries(MODEL_CATALOG).map(([slot, list]) => [slot, list.map((m) => ({ ...m, priceText: priceText(m), recommended: RECOMMENDED[slot as keyof typeof RECOMMENDED] === m.id }))]));
    return { ...st, presenterUrl: m ? publicUrl(m) : null, modelCatalog, sarvamReady: sarvam > 0, sarvamVoices: SARVAM_VOICES };
  };
  app.get("/settings", { preHandler: [requireAuth(), requirePro()] }, async () => withPortrait(await getProSettings()));
  app.patch("/settings", { preHandler: [requireAuth("settings:edit"), requirePro()] }, async (req) => {
    const b = parse(settingsBody.passthrough(), req.body);
    delete (b as Record<string, unknown>).presenterUrl;
    if (b.presenterMediaId) {
      const m = await prisma.mediaAsset.findUnique({ where: { id: b.presenterMediaId } });
      if (!m || m.kind !== "image") throw badRequest("Choose a portrait photo from the Media Library");
    }
    if (b.autoPlan?.time) {
      const [h, m] = b.autoPlan.time.split(":").map(Number);
      const hours = (await getSettings()).postingHours;
      if (h * 60 + m < hours.start * 60 || h * 60 + m > hours.end * 60) throw badRequest(`Choose a time inside posting hours (${hours.start}:00 to ${hours.end}:00)`);
    }
    const before = await getProSettings();
    const next = await updateProSettings(b as never, req.user!.id);
    if (b.autoPlan) {
      // Switching off removes the planned (not yet made) Pro posts; switching on or changing the plan fills the calendar.
      if (!next.autoPlan.enabled && before.autoPlan.enabled) await clearPlannedProPosts();
      else if (next.autoPlan.enabled) {
        if (JSON.stringify(before.autoPlan) !== JSON.stringify(next.autoPlan) && before.autoPlan.enabled) await clearPlannedProPosts();
        await planProPosts();
      }
    }
    await audit({ userId: req.user!.id, action: "pro.settings_updated", entityType: "setting", entityId: "pro", details: Object.keys(b) });
    return withPortrait(next);
  });

  /** The fal.ai catalogue entries, their configured rows and this month's spend. */
  app.get("/providers", { preHandler: [requireAuth(), requirePro()] }, async () => {
    const rows = await prisma.aiProviderConfig.findMany({ where: { provider: { in: FAL_PROVIDERS } }, select: { id: true, provider: true, label: true, capability: true, model: true, enabled: true, isFree: true, allowPaid: true, monthlyCostLimitUsd: true, organizationId: true, encryptedApiKey: true } });
    return {
      catalog: PROVIDER_CATALOG.filter((c) => FAL_PROVIDERS.includes(c.provider)),
      configured: rows.map(({ encryptedApiKey, ...r }) => ({ ...r, hasKey: !!encryptedApiKey })),
      prices: (await getProSettings()).prices,
      voice: (await prisma.aiProviderConfig.findMany({ where: { provider: "sarvam" }, select: { id: true, label: true, enabled: true, allowPaid: true, monthlyCostLimitUsd: true, organizationId: true, encryptedApiKey: true } })).map(({ encryptedApiKey, ...r }) => ({ ...r, hasKey: !!encryptedApiKey })),
      spend: await spend(),
    };
  });

  /** Subscription & access (organization owner/admin): who in the team may use Pro Studio. */
  app.get("/access", { preHandler: requireAuth("users:manage") }, async () => {
    const [plan, pro, members] = await Promise.all([
      proStatus(), getProSettings(),
      prisma.membership.findMany({ where: { organizationId: currentOrgId(), active: true }, include: { user: { select: { id: true, name: true, email: true, active: true } } }, orderBy: { createdAt: "asc" } }),
    ]);
    const request = await prisma.systemSetting.findUnique({ where: { key: `proRequest:${currentOrgId()}` } });
    return {
      ...plan, requested: (request?.value as { at?: string } | undefined)?.at ?? null,
      members: members.filter((m) => m.user.active).map((m) => ({
        id: m.user.id, name: m.user.name, email: m.user.email, role: m.role,
        allowed: m.role === "OWNER" || m.role === "ADMIN" || (m.role === "EDITOR" && pro.allowedUserIds.includes(m.user.id)),
        fixed: m.role !== "EDITOR",
      })),
    };
  });
  app.put("/access", { preHandler: requireAuth("users:manage") }, async (req) => {
    const b = parse(z.object({ userIds: z.array(z.string().max(60)).max(500) }), req.body);
    const editors = await prisma.membership.findMany({ where: { organizationId: currentOrgId(), role: "EDITOR", userId: { in: b.userIds } }, select: { userId: true } });
    await updateProSettings({ allowedUserIds: editors.map((e) => e.userId) }, req.user!.id);
    await audit({ userId: req.user!.id, action: "pro.access_updated", entityType: "setting", entityId: "pro", details: { allowed: editors.length } });
    return { allowedUserIds: editors.map((e) => e.userId) };
  });
  /** Owner asks the platform owner to switch this organization to Pro (nothing is charged automatically). */
  app.post("/request", { preHandler: requireAuth("users:manage"), config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ note: z.string().max(500).optional() }), req.body);
    const org = req.org!;
    if ((await proStatus()).active) throw badRequest("Pro is already active for this organization");
    const at = new Date().toISOString();
    await prisma.systemSetting.upsert({ where: { key: `proRequest:${org.id}` }, create: { key: `proRequest:${org.id}`, value: { at, by: req.user!.id, note: b.note ?? null }, updatedBy: req.user!.id }, update: { value: { at, by: req.user!.id, note: b.note ?? null }, updatedBy: req.user!.id } });
    const who = req.user!.name || "The owner";
    await withOrg(DEFAULT_ORG_ID, () => notify({ event: "system", severity: "info", title: `Pro requested: ${org.name}`, body: `${who} asked to subscribe ${org.name} to Pro.${b.note ? ` Note: ${b.note}` : ""} Switch it on in Organizations → Edit → Pro plan.`, data: { url: `${env.APP_BASE_URL.replace(/\/$/, "")}/admin/` }, dedupeKey: `prorequest:${org.id}:${at.slice(0, 10)}` }));
    await audit({ userId: req.user!.id, action: "pro.requested", entityType: "organization", entityId: org.id, details: { note: b.note } });
    return { requested: at };
  });

  /** Upcoming automatic Pro posts (calendar), with this month's budget use. */
  app.get("/auto", { preHandler: requireAuth() }, async () => {
    const pro = await getProSettings();
    const jobs = await prisma.proJob.findMany({ where: { createdBy: "auto", status: { not: "cancelled" } }, orderBy: { createdAt: "desc" }, take: 40 });
    const posts = await prisma.contentPost.findMany({ where: { id: { in: jobs.map((j) => j.postId).filter((x): x is string => !!x) } }, select: { id: true, scheduledAt: true, status: true, title: true } });
    const monthStart = istNow().startOf("month").toJSDate();
    const monthEnd = istNow().endOf("month").toJSDate();
    const rows = jobs.map((j) => ({ id: j.id, format: j.format, idea: j.idea, status: j.status, stage: j.stage, estimateUsd: j.estimateUsd, costUsd: j.costUsd, post: posts.find((p) => p.id === j.postId) ?? null }))
      .filter((r) => r.post).sort((a, b) => +new Date(a.post!.scheduledAt!) - +new Date(b.post!.scheduledAt!));
    const thisMonth = rows.filter((r) => r.post!.scheduledAt! >= monthStart && r.post!.scheduledAt! <= monthEnd && r.post!.status !== "CANCELLED");
    return { autoPlan: pro.autoPlan, items: rows, month: { count: thisMonth.length, usd: Math.round(thisMonth.reduce((a, r) => a + Math.max(r.estimateUsd, r.costUsd), 0) * 100) / 100 } };
  });
  app.post("/auto/plan", { preHandler: [requireAuth("settings:edit"), requirePro()] }, async () => planProPosts());

  // ── Monthly Pro plan: expected output first, approve, then automatic generation and posting ──
  const MONTH = z.string().regex(/^\d{4}-\d{2}$/);
  app.get("/plan", { preHandler: requireAuth() }, async (req) => {
    const { month } = parse(z.object({ month: MONTH.optional() }), req.query);
    const m = month ?? istNow().toFormat("yyyy-MM");
    const p = await monthPlan(m);
    const pro = await getProSettings();
    return {
      month: m, usd: Math.round(p.usd * 100) / 100, proposed: p.proposed, approved: p.approved, budgetUsd: pro.autoPlan.monthlyBudgetUsd, enabled: pro.autoPlan.enabled,
      items: p.items.map(({ post, job }) => {
        const spec = job!.spec as Record<string, any> | null;
        return {
          jobId: job!.id, postId: post.id, at: post.scheduledAt, postStatus: post.status, status: job!.status, stage: job!.stage, error: job!.error,
          format: job!.format, idea: job!.idea, channels: job!.channels, estimateUsd: job!.estimateUsd, costUsd: job!.costUsd,
          expected: spec && {
            title: spec.title, hook: spec.hook_line, instagramCaption: spec.instagram_caption, facebookCaption: spec.facebook_caption,
            hashtags: [...(spec.instagram_hashtags ?? [])], firstComment: spec.first_comment, voiceover: spec.voiceover_script, style: spec.character_style_bible,
            scenes: (spec.scenes ?? []).map((sc: Record<string, any>) => ({ headline: sc.slide_headline, subtext: sc.slide_subtext, narration: sc.narration_text, seconds: sc.duration_sec, camera: sc.camera, lighting: sc.lighting, motion: sc.motion, picture: String(sc.visual_prompt ?? "").split(" Camera:")[0] })),
          },
        };
      }),
    };
  });
  app.post("/plan/propose", { preHandler: [requireAuth("settings:edit"), requirePro()] }, async (req) => {
    const { month } = parse(z.object({ month: MONTH }), req.body);
    if (!(await getProSettings()).autoPlan.enabled) throw badRequest("Switch on automatic Pro posts in Pro settings first");
    return planProMonth(month);
  });
  app.post("/plan/approve", { preHandler: [requireAuth("content:approve"), requirePro()] }, async (req) => {
    const b = parse(z.object({ month: MONTH, jobIds: z.array(z.string()).optional() }), req.body);
    if (!(await falKey())) throw badRequest("Add your fal.ai key first (Pro providers & costs), so the approved posts can be made.");
    return approvePlan(b.month, b.jobIds ?? null, req.user!.id);
  });
  app.post("/plan/items/:id/redo", { preHandler: [requireAuth("content:edit"), requirePro()] }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ idea: z.string().trim().min(5).max(500).optional() }), req.body);
    try { return await redoPlanItem(id, b.idea); } catch (e) { throw badRequest((e as Error).message); }
  });
  app.delete("/plan/items/:id", { preHandler: requireAuth("content:edit") }, async (req) => {
    try { await removePlanItem(parse(idParam, req.params).id); return { ok: true }; } catch (e) { throw badRequest((e as Error).message); }
  });

  app.post("/estimate", { preHandler: requireAuth() }, async (req) => {
    const b = parse(z.object({ format: FORMAT, scenes: z.number().int().min(1).max(12).optional(), seconds: z.number().min(3).max(90).optional(), slides: z.number().int().min(1).max(10).optional() }), req.body);
    const ps = await getProSettings();
    return { usd: estimateCost(b.format, ps.prices, { ...b, models: ps.models }) };
  });

  app.post("/jobs", { preHandler: [requireAuth("content:edit"), requireProUser()], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req) => {
    const b = parse(z.object({
      format: FORMAT, idea: z.string().trim().min(5, "Describe the post in a sentence or two").max(2000), channels: z.array(PLATFORM).min(1),
      tone: z.string().max(60).optional(), language: z.enum(["en", "hi", "hinglish"]).default("en"),
    }), req.body);
    if (!(await falKey())) throw badRequest("Add a fal.ai key first: Pro Studio → Pro providers & costs (tick “Allow paid usage” and set a monthly limit).");
    if (b.format === "avatar_reel") {
      const pro = await getProSettings();
      if (!pro.presenterMediaId || !pro.presenterConsent) throw badRequest("Avatar Reels need a presenter portrait with written consent: Pro Studio → Pro settings.");
    }
    const running = await prisma.proJob.count({ where: { status: "running" } });
    if (running >= 3) throw badRequest("Three Pro jobs are already running. Wait for one to finish.");
    const job = await startProJob({ ...b, userId: req.user!.id });
    await audit({ userId: req.user!.id, action: "pro.job_started", entityType: "pro_job", entityId: job.id, details: { format: b.format, estimateUsd: job.estimateUsd } });
    return jobView(job.id);
  });

  app.get("/jobs", { preHandler: requireAuth() }, async () =>
    prisma.proJob.findMany({ orderBy: { createdAt: "desc" }, take: 50, select: { id: true, format: true, idea: true, stage: true, status: true, error: true, estimateUsd: true, costUsd: true, postId: true, createdAt: true, updatedAt: true, channels: true } }));

  app.get("/jobs/:id", { preHandler: requireAuth() }, async (req) => jobView(parse(idParam, req.params).id));

  app.post("/jobs/:id/cancel", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const job = await prisma.proJob.findUniqueOrThrow({ where: { id } });
    if (job.status !== "running") throw badRequest("Only a running job can be cancelled");
    await prisma.proJob.update({ where: { id }, data: { status: "cancelled", error: "Cancelled by user" } });
    await prisma.proTask.updateMany({ where: { jobId: id, state: { in: ["pending", "submitted"] } }, data: { state: "cancelled" } });
    await audit({ userId: req.user!.id, action: "pro.job_cancelled", entityType: "pro_job", entityId: id });
    return jobView(id);
  });

  /** Retries a failed job from the stage where it stopped (finished pictures and clips are kept, so they are not paid for twice). */
  app.post("/jobs/:id/retry", { preHandler: [requireAuth("content:edit"), requireProUser()] }, async (req) => {
    const { id } = parse(idParam, req.params);
    const job = await prisma.proJob.findUniqueOrThrow({ where: { id }, include: { tasks: true } });
    if (job.status === "running" || job.status === "ready") throw badRequest("This job is not stopped");
    const stage = !job.spec ? "prompt" : job.tasks.length && job.tasks.every((t) => t.state === "done") ? "render" : job.voice || !job.format.endsWith("_reel") ? "media" : "voice";
    await prisma.proTask.updateMany({ where: { jobId: id, state: { in: ["failed", "cancelled", "submitted"] } }, data: { state: "pending", attempts: 0, error: null, requestId: null } });
    await prisma.proJob.update({ where: { id }, data: { status: "running", stage, error: null } });
    await enqueueSystem("pro_step", { jobId: id });
    await audit({ userId: req.user!.id, action: "pro.job_retried", entityType: "pro_job", entityId: id, details: { stage } });
    return jobView(id);
  });

  /** Re-checks the finished post against Meta's limits (after caption edits). */
  app.post("/jobs/:id/validate", { preHandler: requireAuth() }, async (req) => {
    const job = await prisma.proJob.findUniqueOrThrow({ where: { id: parse(idParam, req.params).id } });
    if (!job.postId) throw badRequest("The post is not ready yet");
    return validateForMeta(job.postId);
  });
}

/**
 * fal.ai webhook (public). The body is read raw so its ED25519 signature can be checked; anything unsigned is refused.
 * Always 2xx once verified, so fal does not retry results we already have.
 */
export async function falWebhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 5 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  app.post("/fal", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req, reply) => {
    const raw = req.body as Buffer;
    if (!Buffer.isBuffer(raw) || !(await verifyFalWebhook(req.headers, raw))) return reply.code(401).send({ error: "bad_signature" });
    let body: Parameters<typeof handleFalWebhook>[0];
    try { body = JSON.parse(raw.toString("utf8")); } catch { return reply.code(400).send({ error: "bad_json" }); }
    try {
      const matched = await handleFalWebhook(body);
      return { ok: true, matched };
    } catch (err) {
      req.log.warn({ err: (err as Error).message }, "fal webhook handling failed; the poller will retry");
      return { ok: true, matched: false };
    }
  });
}

