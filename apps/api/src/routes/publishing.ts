import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { getSettings, updateSettings } from "../lib/settings.js";
import { retryJob } from "../scheduler/publisher.js";
import { notify } from "../notify/index.js";
import { badRequest } from "../lib/errors.js";
import { idParam, parse } from "./_util.js";
import type { PublishStatus } from "../generated/prisma/enums.js";

const STATUSES = ["SCHEDULED", "QUEUED", "RUNNING", "RETRY_WAIT", "SUCCEEDED", "FAILED", "MISSED", "CANCELLED", "HELD"] as const;

export async function publishingRoutes(app: FastifyInstance) {
  app.get("/status", { preHandler: requireAuth() }, async () => {
    const s = await getSettings();
    const counts = await prisma.publishingJob.groupBy({ by: ["status"], _count: { _all: true } });
    return {
      publishingStopped: s.publishingStopped,
      publishingStoppedReason: s.publishingStoppedReason,
      operatingMode: s.operatingMode,
      counts: Object.fromEntries(STATUSES.map((st) => [st, counts.find((c) => c.status === st)?._count._all ?? 0])),
    };
  });

  /**
   * STOP ALL PUBLISHING. Sets the global flag (checked by the dispatcher and by the publisher just before
   * every API call) and holds every waiting job. A request already in flight to Meta cannot be recalled.
   */
  app.post("/stop", { preHandler: requireAuth("publishing:stop") }, async (req) => {
    const { reason } = parse(z.object({ reason: z.string().trim().max(500).optional() }), req.body);
    const why = reason || "Stopped from the dashboard";
    await updateSettings({ publishingStopped: true, publishingStoppedReason: why }, req.user!.id);
    const held = await prisma.publishingJob.updateMany({ where: { status: { in: ["SCHEDULED", "QUEUED", "RETRY_WAIT"] } }, data: { status: "HELD", lastError: `Held: ${why}` } });
    const running = await prisma.publishingJob.count({ where: { status: "RUNNING" } });
    await audit({ userId: req.user!.id, action: "publishing.stopped", details: { reason: why, held: held.count, running }, ip: req.ip });
    await notify({ event: "system", severity: "critical", title: "All publishing stopped", body: `${req.user!.name ?? req.user!.email} stopped all publishing: ${why}. ${held.count} scheduled job(s) are on hold.` });
    return { publishingStopped: true, held: held.count, inFlight: running };
  });

  /** Resume: clears the flag. Held jobs are released by the next dispatcher tick (if their account is connected); jobs whose time has long passed become MISSED. */
  app.post("/resume", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const s = await getSettings();
    if (!s.publishingStopped) return { publishingStopped: false, held: 0 };
    await updateSettings({ publishingStopped: false, publishingStoppedReason: null }, req.user!.id);
    const held = await prisma.publishingJob.count({ where: { status: "HELD" } });
    await audit({ userId: req.user!.id, action: "publishing.resumed", details: { held }, ip: req.ip });
    await notify({ event: "system", severity: "info", title: "Publishing resumed", body: `${req.user!.name ?? req.user!.email} resumed publishing. ${held} held job(s) will be released if their account is connected.` });
    return { publishingStopped: false, held };
  });

  app.get("/jobs", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({
      status: z.string().optional(), // comma-separated
      platform: z.enum(["FACEBOOK", "INSTAGRAM"]).optional(),
      from: z.string().datetime({ offset: true }).optional(),
      to: z.string().datetime({ offset: true }).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).default(0),
    }), req.query);
    const statuses = q.status?.split(",").filter((s): s is PublishStatus => (STATUSES as readonly string[]).includes(s));
    const where = {
      ...(statuses?.length ? { status: { in: statuses } } : {}),
      ...(q.platform ? { platform: q.platform } : {}),
      ...(q.from || q.to ? { scheduledAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.publishingJob.findMany({ where, orderBy: { scheduledAt: "desc" }, take: q.limit, skip: q.offset, include: { post: { select: { id: true, title: true, category: true, format: true, status: true } } } }),
      prisma.publishingJob.count({ where }),
    ]);
    return { items, total };
  });

  app.get("/jobs/:id", { preHandler: requireAuth() }, async (req) => {
    const { id } = parse(idParam, req.params);
    return prisma.publishingJob.findUniqueOrThrow({ where: { id }, include: { post: { select: { id: true, title: true, status: true } }, attemptsLog: { orderBy: { attemptNo: "asc" } }, socialAccount: { select: { id: true, name: true, platform: true, status: true } } } });
  });

  app.post("/jobs/:id/retry", { preHandler: requireAuth("content:publish") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const job = await prisma.publishingJob.findUniqueOrThrow({ where: { id } });
    if (!["FAILED", "MISSED", "HELD", "CANCELLED"].includes(job.status)) throw badRequest(`A ${job.status.toLowerCase()} job cannot be retried`);
    if (job.externalId) throw badRequest("This job already published successfully; retrying would duplicate the post");
    if ((await getSettings()).publishingStopped) throw badRequest("Publishing is stopped. Resume publishing first.");
    const updated = await retryJob(id);
    await audit({ userId: req.user!.id, action: "publishing.job_retry", entityType: "publishing_job", entityId: id, details: { from: job.status } });
    return updated;
  });

  app.post("/jobs/:id/cancel", { preHandler: requireAuth("content:publish") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await prisma.publishingJob.updateMany({ where: { id, status: { in: ["SCHEDULED", "RETRY_WAIT", "HELD", "QUEUED", "MISSED", "FAILED"] } }, data: { status: "CANCELLED", leaseUntil: null } });
    if (!r.count) throw badRequest("Only waiting jobs can be cancelled (running or published jobs cannot)");
    await audit({ userId: req.user!.id, action: "publishing.job_cancelled", entityType: "publishing_job", entityId: id });
    return { ok: true };
  });

  app.get("/failed", { preHandler: requireAuth() }, async () => prisma.publishingJob.findMany({
    where: { status: { in: ["FAILED", "MISSED"] } },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: { post: { select: { id: true, title: true } }, attemptsLog: { orderBy: { attemptNo: "desc" }, take: 1 } },
  }));

  app.get("/audit", { preHandler: requireAuth("audit:view") }, async (req) => {
    const q = parse(z.object({ action: z.string().max(100).optional(), entityType: z.string().max(60).optional(), entityId: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(500).default(100), before: z.string().datetime({ offset: true }).optional() }), req.query);
    return prisma.auditLog.findMany({
      where: { ...(q.action ? { action: { startsWith: q.action } } : {}), ...(q.entityType ? { entityType: q.entityType } : {}), ...(q.entityId ? { entityId: q.entityId } : {}), ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
      orderBy: { createdAt: "desc" },
      take: q.limit,
      include: { user: { select: { name: true, email: true } } },
    });
  });
}
