import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { badRequest } from "../lib/errors.js";
import { getSettings } from "../lib/settings.js";
import { formatIst, inPostingHours, nextPostingTime, postingHoursLabel } from "../lib/time.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { snapshotVersion } from "../content/versions.js";
import { checkPost } from "../content/safety.js";
import { buildCreatives, contentHashOf } from "../content/generator.js";
import type { Copy } from "../content/captions.js";
import { cancelPublishing, reschedule, schedulePublishing } from "../scheduler/schedule.js";
import { enqueueGenerate } from "../jobs/queues.js";
import { mediaDto } from "./media.js";
import { idParam, parse } from "./_util.js";

const CATEGORY = z.enum(["ACADEMIC", "SCHOOL_LIFE", "PARENT_TRUST", "ADMISSIONS", "PARENT_EDUCATION", "ACHIEVEMENT", "LOCAL", "BRAND"]);
const FORMAT = z.enum(["IMAGE", "CAROUSEL", "REEL", "STORY"]);
const PLATFORM = z.enum(["FACEBOOK", "INSTAGRAM"]);
const STATUS = z.enum(["DRAFT", "GENERATING", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "PARTIALLY_PUBLISHED", "FAILED", "REJECTED", "CANCELLED"]);

export async function loadPost(id: string) {
  const post = await prisma.contentPost.findUniqueOrThrow({
    where: { id },
    include: {
      media: { include: { media: true }, orderBy: [{ role: "asc" }, { position: "asc" }] },
      publishingJobs: { include: { attemptsLog: { orderBy: { attemptNo: "desc" }, take: 5 } } },
      versions: { orderBy: { version: "desc" }, take: 30, select: { id: true, version: true, source: true, reason: true, createdAt: true, changedBy: true } },
      slot: true, campaign: true, admissionCampaign: true,
      snapshots: { orderBy: { periodStart: "desc" }, take: 10 },
    },
  });
  return { ...post, media: post.media.map((pm) => ({ ...pm, media: mediaDto(pm.media) })) };
}

async function resafety(id: string) {
  const post = await prisma.contentPost.findUniqueOrThrow({ where: { id } });
  const media = await prisma.postMedia.findMany({ where: { postId: id }, include: { media: true } });
  const safety = await checkPost(post, media.map((m) => m.media));
  return prisma.contentPost.update({ where: { id }, data: { safetyStatus: safety.status, safetyNotes: safety as object } });
}

export async function postRoutes(app: FastifyInstance) {
  app.get("/", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ status: z.string().optional(), category: CATEGORY.optional(), format: FORMAT.optional(), from: z.string().optional(), to: z.string().optional(), q: z.string().optional(), take: z.coerce.number().max(200).default(50), skip: z.coerce.number().default(0) }), req.query);
    const statuses = q.status?.split(",").filter((s) => STATUS.safeParse(s).success) as z.infer<typeof STATUS>[] | undefined;
    const where = {
      ...(statuses?.length ? { status: { in: statuses } } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.format ? { format: q.format } : {}),
      ...(q.from || q.to ? { scheduledAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: "insensitive" as const } }, { captionInstagram: { contains: q.q, mode: "insensitive" as const } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.contentPost.findMany({
        where, orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }], take: q.take, skip: q.skip,
        include: { media: { where: { role: { in: ["final", "cover"] } }, include: { media: true }, orderBy: { position: "asc" } }, publishingJobs: { select: { id: true, platform: true, status: true, permalink: true, lastError: true } } },
      }),
      prisma.contentPost.count({ where }),
    ]);
    return { items: items.map((p) => ({ ...p, media: p.media.map((pm) => ({ ...pm, media: mediaDto(pm.media) })) })), total };
  });

  app.get("/:id", { preHandler: requireAuth() }, async (req) => loadPost(parse(idParam, req.params).id));

  /** Create a post manually (optionally from a brief that the AI expands). */
  app.post("/", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({
      title: z.string().max(200).default("New post"), category: CATEGORY, format: FORMAT, platforms: z.array(PLATFORM).min(1),
      language: z.enum(["en", "hi", "hinglish"]).default("en"), brief: z.string().max(3000).optional(), scheduledAt: z.string().datetime().optional(),
      admissionCampaignId: z.string().optional(), campaignId: z.string().optional(), generate: z.boolean().default(true),
      captionFacebook: z.string().max(5000).optional(), captionInstagram: z.string().max(2200).optional(), overlayHeadline: z.string().max(120).optional(), overlaySubtext: z.string().max(240).optional(), cta: z.string().max(80).optional(),
    }), req.body);
    const post = await prisma.contentPost.create({
      data: {
        title: b.title, category: b.category, format: b.format, platforms: b.platforms, language: b.language, brief: b.brief, scheduledAt: b.scheduledAt ? new Date(b.scheduledAt) : null,
        admissionCampaignId: b.admissionCampaignId, campaignId: b.campaignId, createdBy: "user", status: b.generate ? "GENERATING" : "DRAFT",
        captionFacebook: b.captionFacebook, captionInstagram: b.captionInstagram, overlayHeadline: b.overlayHeadline, overlaySubtext: b.overlaySubtext, cta: b.cta,
      },
    });
    await snapshotVersion(post.id, "user", "created", req.user!.id);
    if (b.generate) await enqueueGenerate(post.id, { userId: req.user!.id });
    await audit({ userId: req.user!.id, action: "post.created", entityType: "post", entityId: post.id, details: { category: b.category, format: b.format } });
    return post;
  });

  /** Edit copy. Every edit is versioned; safety is re-checked; scheduled jobs pick up the new content automatically. */
  app.patch("/:id", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      title: z.string().max(200).optional(), captionFacebook: z.string().max(5000).nullable().optional(), captionInstagram: z.string().max(2200).nullable().optional(),
      hashtags: z.array(z.string().regex(/^#?[\p{L}\p{N}_]+$/u).max(60)).max(30).optional(), cta: z.string().max(80).nullable().optional(), ctaLink: z.string().url().nullable().optional().or(z.literal("")),
      overlayHeadline: z.string().max(120).nullable().optional(), overlaySubtext: z.string().max(240).nullable().optional(), platforms: z.array(PLATFORM).min(1).optional(),
      language: z.enum(["en", "hi", "hinglish"]).optional(), brief: z.string().max(3000).nullable().optional(), category: CATEGORY.optional(),
      firstComment: z.string().max(2200).nullable().optional(), altText: z.string().max(1000).nullable().optional(),
    }), req.body);
    const cur = await prisma.contentPost.findUniqueOrThrow({ where: { id } });
    if (["PUBLISHED", "PUBLISHING"].includes(cur.status)) throw badRequest("Published posts cannot be edited");
    const data = { ...b, ...(b.ctaLink !== undefined ? { ctaLink: b.ctaLink || null } : {}), hashtags: b.hashtags?.map((h) => (h.startsWith("#") ? h : `#${h}`)) };
    let post = await prisma.contentPost.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
    post = await prisma.contentPost.update({ where: { id }, data: { contentHash: contentHashOf(post.captionFacebook, post.captionInstagram, post.overlayHeadline) } });
    post = await resafety(id);
    if (b.platforms && post.status === "SCHEDULED") {
      await cancelPublishing(id);
      await schedulePublishing(id);
    }
    await snapshotVersion(id, "user", "edited", req.user!.id);
    await audit({ userId: req.user!.id, action: "post.edited", entityType: "post", entityId: id, details: Object.keys(b) });
    return loadPost(id);
  });

  /** Re-run the safety rules on the current text (e.g. after the rules were updated). */
  app.post("/:id/safety-check", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await resafety(id);
    await audit({ userId: req.user!.id, action: "post.safety_rechecked", entityType: "post", entityId: id });
    return loadPost(id);
  });

  /** Re-render the creative with the current on-image text (no new AI copy). */
  app.post("/:id/render", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const post = await prisma.contentPost.findUniqueOrThrow({ where: { id } });
    const meta = (post.aiMeta ?? {}) as Partial<Copy>;
    const copy: Copy = {
      title: post.title, hook: post.hook ?? "", captionFacebook: post.captionFacebook ?? "", captionInstagram: post.captionInstagram ?? "",
      overlayHeadline: post.overlayHeadline ?? post.title, overlaySubtext: post.overlaySubtext ?? "", cta: post.cta ?? "", bullets: [],
      visualPrompt: meta.visualPrompt ?? "Bright Indian school classroom", template: meta.template ?? "photo_headline", attribution: meta.attribution ?? "",
      hashtagIdeas: [], slides: meta.slides ?? [], scenes: meta.scenes ?? [], voiceoverScript: meta.voiceoverScript ?? "", topicKey: meta.topicKey ?? "manual",
    };
    await buildCreatives(post, copy);
    await resafety(id);
    await snapshotVersion(id, "user", "re-rendered", req.user!.id);
    return loadPost(id);
  });

  app.post("/:id/regenerate", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ brief: z.string().max(3000).optional() }), req.body);
    const post = await prisma.contentPost.findUniqueOrThrow({ where: { id } });
    if (["PUBLISHED", "PUBLISHING"].includes(post.status)) throw badRequest("Published posts cannot be regenerated");
    await cancelPublishing(id);
    await prisma.contentPost.update({ where: { id }, data: { status: "GENERATING", ...(b.brief ? { brief: b.brief } : {}) } });
    await enqueueGenerate(id, { userId: req.user!.id, regenerate: true });
    await audit({ userId: req.user!.id, action: "post.regenerate", entityType: "post", entityId: id });
    return loadPost(id);
  });

  app.post("/:id/approve", { preHandler: requireAuth("content:approve") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ scheduledAt: z.string().datetime().optional(), overrideFlags: z.boolean().default(false) }), req.body);
    let post = await resafety(id);
    if (post.safetyStatus === "blocked") throw badRequest("This post is blocked by the safety policy. Edit the flagged text first.");
    if (post.safetyStatus === "flagged" && !b.overrideFlags) throw badRequest("This post has safety flags. Review them and approve with override if they are acceptable.");
    if (b.scheduledAt) post = await prisma.contentPost.update({ where: { id }, data: { scheduledAt: new Date(b.scheduledAt) } });
    if (!post.scheduledAt) throw badRequest("Set a publishing time before approving");
    if (post.scheduledAt < new Date(Date.now() - 60_000)) throw badRequest("The scheduled time is in the past. Choose a new time.");
    await assertPostingHours(post.scheduledAt);
    await prisma.contentPost.update({ where: { id }, data: { status: "APPROVED", rejectionReason: null } });
    await schedulePublishing(id);
    await snapshotVersion(id, "user", b.overrideFlags ? "approved (flags overridden)" : "approved", req.user!.id);
    await audit({ userId: req.user!.id, action: "post.approved", entityType: "post", entityId: id, details: { override: b.overrideFlags, safety: post.safetyStatus } });
    return loadPost(id);
  });

  app.post("/:id/reject", { preHandler: requireAuth("content:approve") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ reason: z.string().max(1000).default("") }), req.body);
    await cancelPublishing(id);
    await prisma.contentPost.update({ where: { id }, data: { status: "REJECTED", rejectionReason: b.reason } });
    await snapshotVersion(id, "user", `rejected: ${b.reason}`, req.user!.id);
    await audit({ userId: req.user!.id, action: "post.rejected", entityType: "post", entityId: id, details: b });
    return loadPost(id);
  });

  app.post("/:id/reschedule", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ scheduledAt: z.string().datetime() }), req.body);
    const at = new Date(b.scheduledAt);
    if (at < new Date(Date.now() - 60_000)) throw badRequest("Choose a time in the future");
    await assertPostingHours(at);
    const post = await prisma.contentPost.findUniqueOrThrow({ where: { id }, include: { slot: { select: { id: true } } } });
    if (["PUBLISHED", "PUBLISHING"].includes(post.status)) throw badRequest("Published posts cannot be rescheduled");
    await reschedule(id, at);
    if (post.slot) await prisma.calendarSlot.updateMany({ where: { postId: id }, data: { slotAt: at } }).catch(() => undefined);
    if (["FAILED", "PARTIALLY_PUBLISHED", "SCHEDULED"].includes(post.status) && (await prisma.publishingJob.count({ where: { postId: id } }))) await prisma.contentPost.update({ where: { id }, data: { status: "SCHEDULED" } });
    await snapshotVersion(id, "user", "rescheduled", req.user!.id);
    await audit({ userId: req.user!.id, action: "post.rescheduled", entityType: "post", entityId: id, details: b });
    return loadPost(id);
  });

  app.post("/:id/publish-now", { preHandler: requireAuth("content:publish") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const post = await resafety(id);
    if (post.safetyStatus === "blocked") throw badRequest("Blocked by the safety policy");
    if (!["APPROVED", "SCHEDULED", "PENDING_APPROVAL", "FAILED", "PARTIALLY_PUBLISHED"].includes(post.status)) throw badRequest(`Cannot publish a ${post.status.toLowerCase()} post`);
    // Outside posting hours "Publish now" means "at the next opening" (e.g. 7 AM), never at an odd hour.
    const hours = (await getSettings()).postingHours;
    const at = nextPostingTime(new Date(), hours);
    await prisma.contentPost.update({ where: { id }, data: { scheduledAt: at, status: "APPROVED" } });
    await reschedule(id, at);
    await schedulePublishing(id);
    await audit({ userId: req.user!.id, action: "post.publish_now", entityType: "post", entityId: id, details: { at: at.toISOString() } });
    const out = await loadPost(id);
    return at.getTime() > Date.now() + 60_000 ? { ...out, notice: `Posting hours are ${postingHoursLabel(hours)}. This will go out at ${formatIst(at, "hh:mm a, dd LLL")}.` } : out;
  });

  app.post("/:id/cancel", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await cancelPublishing(id);
    await prisma.contentPost.update({ where: { id }, data: { status: "CANCELLED" } });
    await audit({ userId: req.user!.id, action: "post.cancelled", entityType: "post", entityId: id });
    return loadPost(id);
  });

  app.get("/:id/versions/:version", { preHandler: requireAuth() }, async (req) => {
    const p = parse(z.object({ id: z.string(), version: z.coerce.number() }), req.params);
    return prisma.contentVersion.findUniqueOrThrow({ where: { postId_version: { postId: p.id, version: p.version } } });
  });

  app.post("/:id/versions/:version/restore", { preHandler: requireAuth("content:edit") }, async (req) => {
    const p = parse(z.object({ id: z.string(), version: z.coerce.number() }), req.params);
    const v = await prisma.contentVersion.findUniqueOrThrow({ where: { postId_version: { postId: p.id, version: p.version } } });
    const s = v.snapshot as Record<string, unknown>;
    await prisma.contentPost.update({ where: { id: p.id }, data: { title: s.title as string, captionFacebook: s.captionFacebook as string, captionInstagram: s.captionInstagram as string, hashtags: s.hashtags as string[], cta: s.cta as string, overlayHeadline: s.overlayHeadline as string, overlaySubtext: s.overlaySubtext as string } });
    await resafety(p.id);
    await snapshotVersion(p.id, "user", `restored v${p.version}`, req.user!.id);
    return loadPost(p.id);
  });
}

async function assertPostingHours(at: Date) {
  const hours = (await getSettings()).postingHours;
  if (!inPostingHours(at, hours)) throw badRequest(`Posts go out only from ${postingHoursLabel(hours)} IST. Choose a time in that window.`);
}
