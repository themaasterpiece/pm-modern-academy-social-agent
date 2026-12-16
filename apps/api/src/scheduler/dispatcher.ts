import { prisma, prismaBase } from "../lib/db.js";
import { withOrg } from "../lib/tenant.js";
import { logger } from "../lib/logger.js";
import { getSettings } from "../lib/settings.js";
import { notify } from "../notify/index.js";
import { liveOrgWhere } from "../lib/orgExpiry.js";
import { formatIst, inPostingHours, nextPostingTime, postingHoursLabel } from "../lib/time.js";

export type Enqueue = (jobId: string, attempt: number) => Promise<void>;

/**
 * One dispatcher tick (runs every 30 s from the worker; also on startup):
 *  1. recover jobs whose worker died mid-publish (expired lease)
 *  2. requeue jobs lost from Redis
 *  3. mark never-attempted jobs older than the grace window as MISSED (alert) instead of posting stale content
 *  4. release HELD jobs once STOP ALL is lifted / the account is connected again
 *  5. enqueue due jobs exactly once (conditional status update + BullMQ jobId dedupe)
 */
export async function dispatchTick(enqueue: Enqueue, now = new Date()): Promise<{ recovered: number; missed: number; released: number; enqueued: number }> {
  // Each organization has its own settings (posting hours, late-post window, STOP ALL), so dispatch runs per organization.
  const orgs = await prismaBase.organization.findMany({ where: liveOrgWhere(now), select: { id: true }, orderBy: { createdAt: "asc" } });
  const total = { recovered: 0, missed: 0, released: 0, enqueued: 0 };
  for (const o of orgs) {
    const r = await withOrg(o.id, () => dispatchTickForOrg(enqueue, now));
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
  }
  return total;
}

async function dispatchTickForOrg(enqueue: Enqueue, now: Date): Promise<{ recovered: number; missed: number; released: number; enqueued: number }> {
  const settings = await getSettings();
  const graceMs = settings.missedGraceMinutes * 60_000;

  const recovered = await prisma.publishingJob.updateMany({
    where: { status: "RUNNING", leaseUntil: { lt: now } },
    data: { status: "RETRY_WAIT", runAt: now, leaseUntil: null, lastError: "Recovered after worker interruption" },
  });
  await prisma.publishingJob.updateMany({
    where: { status: "QUEUED", updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
    data: { status: "RETRY_WAIT", runAt: now },
  });

  // Posting hours: anything due outside them (publish-now, retries, old schedules) waits for the next opening.
  if (!inPostingHours(now, settings.postingHours)) {
    const next = nextPostingTime(now, settings.postingHours);
    const early = await prisma.publishingJob.findMany({ where: { status: { in: ["SCHEDULED", "RETRY_WAIT", "HELD"] }, runAt: { lte: next } } });
    for (const j of early) {
      if (j.runAt.getTime() === next.getTime() && j.scheduledAt.getTime() === next.getTime()) continue;
      await prisma.publishingJob.update({ where: { id: j.id }, data: { runAt: next, scheduledAt: next, lastError: `Waiting for posting hours (${postingHoursLabel(settings.postingHours)} IST)` } });
      await prisma.contentPost.updateMany({ where: { id: j.postId, status: { in: ["APPROVED", "SCHEDULED", "FAILED", "PARTIALLY_PUBLISHED", "PUBLISHING"] } }, data: { scheduledAt: next } });
    }
  }

  const missedJobs = await prisma.publishingJob.findMany({
    where: { status: { in: ["SCHEDULED", "HELD"] }, attempts: 0, scheduledAt: { lt: new Date(now.getTime() - graceMs) } },
    include: { post: { select: { title: true } } },
  });
  for (const j of missedJobs) {
    await prisma.publishingJob.update({ where: { id: j.id }, data: { status: "MISSED", lastError: `Not published within ${settings.missedGraceMinutes} min of the scheduled time` } });
    await notify({ event: "publish_failed", severity: "warning", title: `Missed post: ${j.post.title}`, body: `It was scheduled for ${formatIst(j.scheduledAt)} but could not be published in time (${j.lastError ?? "system was offline or publishing was stopped"}). Reschedule it from the calendar.`, data: { jobId: j.id }, dedupeKey: `missed:${j.id}` });
  }
  // Retries that run far past their slot are given up (and alerted).
  const stale = await prisma.publishingJob.findMany({ where: { status: "RETRY_WAIT", scheduledAt: { lt: new Date(now.getTime() - graceMs * 4) } }, include: { post: { select: { title: true } } } });
  for (const j of stale) {
    await prisma.publishingJob.update({ where: { id: j.id }, data: { status: "FAILED", errorClass: "transient_exhausted", lastError: `Retry window exceeded: ${j.lastError ?? ""}` } });
    await notify({ event: "publish_failed", severity: "critical", title: `Publishing failed: ${j.post.title}`, body: `Retries did not succeed within the allowed window. Last error: ${j.lastError}`, data: { jobId: j.id }, dedupeKey: `stale:${j.id}` });
  }

  let released = 0;
  if (!settings.publishingStopped) {
    const held = await prisma.publishingJob.findMany({ where: { status: "HELD" } });
    for (const j of held) {
      const acc = await prisma.socialAccount.findFirst({ where: { platform: j.platform, active: true, status: { in: ["CONNECTED", "EXPIRING", "PERMISSION_MISSING"] } } });
      if (!acc) continue;
      await prisma.publishingJob.update({ where: { id: j.id }, data: { status: j.attempts > 0 ? "RETRY_WAIT" : "SCHEDULED", runAt: j.runAt > now ? j.runAt : now, socialAccountId: acc.id } });
      released++;
    }
  }

  let enqueued = 0;
  if (!settings.publishingStopped) {
    const due = await prisma.publishingJob.findMany({ where: { status: { in: ["SCHEDULED", "RETRY_WAIT"] }, runAt: { lte: now } }, orderBy: { runAt: "asc" }, take: 50 });
    for (const j of due) {
      const ok = await prisma.publishingJob.updateMany({ where: { id: j.id, status: j.status }, data: { status: "QUEUED" } });
      if (!ok.count) continue;
      try {
        await enqueue(j.id, j.attempts);
        enqueued++;
      } catch (err) {
        logger.error({ err, jobId: j.id }, "enqueue failed, will retry next tick");
        await prisma.publishingJob.update({ where: { id: j.id }, data: { status: j.status } });
      }
    }
  }
  if (recovered.count || missedJobs.length || released || enqueued) logger.info({ recovered: recovered.count, missed: missedJobs.length, released, enqueued }, "dispatch tick");
  return { recovered: recovered.count, missed: missedJobs.length, released, enqueued };
}
