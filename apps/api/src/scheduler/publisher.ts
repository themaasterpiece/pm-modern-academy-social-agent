import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId, DEFAULT_ORG_ID, hasOrgContext, withOrg } from "../lib/tenant.js";
import { logger } from "../lib/logger.js";
import { getSettings } from "../lib/settings.js";
import { audit } from "../lib/audit.js";
import { notify } from "../notify/index.js";
import { formatIst } from "../lib/time.js";
import { checkPost } from "../content/safety.js";
import { graph, MetaError } from "../meta/graph.js";
import { pageToken, tokenParams } from "../meta/oauth.js";
import { publishFacebook, publishInstagram, type PublishContext, type PublishResult } from "../meta/publish.js";
import { trackedCaption } from "../analytics/links.js";
import type { PublishingJob } from "../generated/prisma/client.js";

export const LEASE_MS = 10 * 60_000;

/** Exponential backoff with ±10% jitter: 1, 2, 4, 8, 16, 32 … minutes, capped at 60. */
export function backoffMs(attempt: number): number {
  const base = Math.min(60_000 * 2 ** Math.max(0, attempt - 1), 3_600_000);
  return Math.round(base * (0.9 + Math.random() * 0.2));
}

/** Test hook to replace the Meta publishers. */
export const publishers = { FACEBOOK: publishFacebook, INSTAGRAM: publishInstagram };

export type ProcessOutcome = "success" | "retry" | "failed" | "held" | "skipped" | "cancelled";

async function nextAttemptNo(jobId: string) {
  return (await prisma.publishingAttempt.count({ where: { jobId } })) + 1;
}

async function refreshPostStatus(postId: string) {
  const jobs = await prisma.publishingJob.findMany({ where: { postId, status: { not: "CANCELLED" } } });
  if (!jobs.length) return;
  const ok = jobs.filter((j) => j.status === "SUCCEEDED").length;
  const failed = jobs.filter((j) => ["FAILED", "MISSED"].includes(j.status)).length;
  let status: "PUBLISHED" | "PARTIALLY_PUBLISHED" | "FAILED" | "PUBLISHING" | "SCHEDULED";
  if (ok === jobs.length) status = "PUBLISHED";
  else if (ok > 0 && ok + failed === jobs.length) status = "PARTIALLY_PUBLISHED";
  else if (failed === jobs.length) status = "FAILED";
  else if (jobs.some((j) => ["RUNNING", "QUEUED"].includes(j.status))) status = "PUBLISHING";
  else status = ok > 0 ? "PARTIALLY_PUBLISHED" : "SCHEDULED";
  await prisma.contentPost.update({ where: { id: postId }, data: { status, ...(status === "PUBLISHED" ? { publishedAt: new Date() } : {}) } });
}

/**
 * Executes one publishing job. Safe to call concurrently and repeatedly:
 * the job is claimed with a conditional update and a lease, and a stored externalId/containerId
 * makes a retry resume instead of posting twice.
 */
/** Publishes as the organization that owns the job (queue messages carry only the job id). */
export async function processJob(jobId: string): Promise<ProcessOutcome> {
  const owner = await prismaBase.publishingJob.findUnique({ where: { id: jobId }, select: { organizationId: true } });
  if (!owner) return "skipped";
  const orgId = owner.organizationId ?? DEFAULT_ORG_ID;
  if (hasOrgContext() && currentOrgId() === orgId) return processJobInOrg(jobId);
  return withOrg(orgId, () => processJobInOrg(jobId));
}

async function processJobInOrg(jobId: string): Promise<ProcessOutcome> {
  const claimed = await prisma.publishingJob.updateMany({
    where: { id: jobId, status: { in: ["QUEUED", "SCHEDULED", "RETRY_WAIT"] }, runAt: { lte: new Date(Date.now() + 5_000) } },
    data: { status: "RUNNING", leaseUntil: new Date(Date.now() + LEASE_MS), attempts: { increment: 1 } },
  });
  if (!claimed.count) return "skipped";
  const job = await prisma.publishingJob.findUniqueOrThrow({ where: { id: jobId }, include: { post: true } });
  const attemptNo = await nextAttemptNo(jobId);
  const started = Date.now();
  const steps: { step: string; data?: unknown }[] = [];
  const record = (outcome: string, extra: { httpStatus?: number; errorCode?: string; message?: string; response?: unknown } = {}) =>
    prisma.publishingAttempt.create({
      data: { jobId, attemptNo, outcome, finishedAt: new Date(), durationMs: Date.now() - started, httpStatus: extra.httpStatus, errorCode: extra.errorCode, message: extra.message?.slice(0, 2000), request: { platform: job.platform, format: job.format, steps: steps.map((s) => s.step) }, response: JSON.parse(JSON.stringify(extra.response ?? steps)) },
    });
  const settings = await getSettings();

  // 1. Emergency stop
  if (settings.publishingStopped) {
    await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "HELD", leaseUntil: null, lastError: "STOP ALL PUBLISHING is active", attempts: { decrement: 1 } } });
    await record("held", { message: "STOP ALL PUBLISHING is active" });
    return "held";
  }
  // 2. Already published (crash after success) → never publish twice
  if (job.externalId) {
    await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "SUCCEEDED", leaseUntil: null } });
    await record("skipped_duplicate", { message: `Already published as ${job.externalId}` });
    await refreshPostStatus(job.postId);
    return "skipped";
  }
  // 3. Post must still be publishable
  if (["CANCELLED", "REJECTED", "DRAFT", "PENDING_APPROVAL"].includes(job.post.status)) {
    await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "CANCELLED", leaseUntil: null, lastError: `Post is ${job.post.status}` } });
    await record("permanent_error", { message: `Post is ${job.post.status.toLowerCase()}` });
    return "cancelled";
  }
  // 4. Same content already published on this platform in the last 7 days → duplicate
  if (job.post.contentHash) {
    const dup = await prisma.publishingJob.findFirst({
      where: { platform: job.platform, status: "SUCCEEDED", id: { not: jobId }, post: { contentHash: job.post.contentHash, id: { not: job.postId } }, publishedAt: { gte: new Date(Date.now() - 7 * 86400_000) } },
    });
    if (dup) {
      await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "FAILED", errorClass: "permanent", leaseUntil: null, lastError: "Duplicate of a post published in the last 7 days" } });
      await record("skipped_duplicate", { message: `Duplicate content of job ${dup.id}` });
      await refreshPostStatus(job.postId);
      return "failed";
    }
  }
  // 5. Final safety check on the exact content being published
  const media = await prisma.postMedia.findMany({ where: { postId: job.postId }, include: { media: true }, orderBy: { position: "asc" } });
  const safety = await checkPost(job.post, media.map((m) => m.media));
  if (safety.status === "blocked") {
    await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "FAILED", errorClass: "permanent", leaseUntil: null, lastError: `Blocked by safety policy: ${safety.issues.map((i) => i.rule).join(", ")}` } });
    await prisma.contentPost.update({ where: { id: job.postId }, data: { safetyStatus: "blocked", safetyNotes: safety as object, status: "PENDING_APPROVAL" } });
    await record("permanent_error", { message: "Blocked by safety policy", response: safety });
    await notify({ event: "publish_failed", severity: "warning", title: `Publishing blocked: ${job.post.title}`, body: safety.issues.map((i) => i.message).join("\n"), data: { postId: job.postId } });
    return "failed";
  }
  // 6. Account connection
  const account = (job.socialAccountId && (await prisma.socialAccount.findUnique({ where: { id: job.socialAccountId } }))) || (await prisma.socialAccount.findFirst({ where: { platform: job.platform, active: true } }));
  if (!account || !account.active || ["NOT_CONNECTED", "EXPIRED"].includes(account.status)) {
    const msg = `${job.platform === "FACEBOOK" ? "Facebook Page" : "Instagram account"} is not connected`;
    await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "HELD", leaseUntil: null, lastError: msg, attempts: { decrement: 1 } } });
    await record("held", { message: msg });
    await notify({ event: "publish_failed", severity: "critical", title: msg, body: `Posts are waiting to be published. Connect the account in ${job.platform === "FACEBOOK" ? "Facebook" : "Instagram"} Integration.`, dedupeKey: `held:${job.platform}:${new Date().toISOString().slice(0, 10)}` });
    return "held";
  }

  const finals = media.filter((m) => m.role === "final").map((m) => m.media);
  const cover = media.find((m) => m.role === "cover")?.media ?? null;
  const school = await prisma.schoolProfile.findFirst();
  const baseCaption = job.platform === "FACEBOOK" ? job.post.captionFacebook ?? job.post.captionInstagram ?? "" : job.post.captionInstagram ?? job.post.captionFacebook ?? "";
  const tags = job.platform === "FACEBOOK" ? job.post.hashtags.slice(0, settings.maxHashtags.FACEBOOK) : job.post.hashtags.slice(0, settings.maxHashtags.INSTAGRAM);
  const captionWithLink = await trackedCaption(job.post, job.platform, baseCaption);
  const caption = `${captionWithLink}${tags.length ? `\n\n${tags.join(" ")}` : ""}`.slice(0, 2200);

  try {
    const token = await pageToken(account.id);
    const ctx: PublishContext = { job, post: job.post, account, token, finals, cover, caption, locationId: school?.fbLocationId ?? null, log: (step, data) => steps.push({ step, data }) };
    const result: PublishResult = await publishers[job.platform](ctx);
    await prisma.publishingJob.update({
      where: { id: jobId },
      data: { status: "SUCCEEDED", externalId: result.externalId, permalink: result.permalink, containerId: result.containerId ?? job.containerId, publishedAt: new Date(), leaseUntil: null, lastError: null, errorClass: null, socialAccountId: account.id },
    });
    await record("success", { response: { result, steps } });
    await refreshPostStatus(job.postId);
    await audit({ actor: "system", action: "post.published", entityType: "post", entityId: job.postId, details: { platform: job.platform, externalId: result.externalId } });
    // Pro posts: the follow-up comment (link or CTA) goes under the post. A failure here never fails the publish.
    if (job.post.firstComment?.trim()) {
      try {
        await graph.post(`${result.externalId}/comments`, { message: job.post.firstComment.trim().slice(0, 2000), ...tokenParams(ctx.token) });
        await audit({ actor: "system", action: "post.first_comment", entityType: "post", entityId: job.postId, details: { platform: job.platform, externalId: result.externalId } });
      } catch (err) {
        logger.warn({ jobId, err: (err as Error).message }, "first comment failed");
        await audit({ actor: "system", action: "post.first_comment_failed", entityType: "post", entityId: job.postId, details: { platform: job.platform, error: (err as Error).message.slice(0, 300) } });
      }
    }
    logger.info({ jobId, platform: job.platform, externalId: result.externalId }, "published");
    return "success";
  } catch (err) {
    const me = err instanceof MetaError ? err : new MetaError((err as Error).message, 0);
    const fresh = await prisma.publishingJob.findUniqueOrThrow({ where: { id: jobId } });
    const transient = me.transient;
    const exhausted = fresh.attempts >= fresh.maxAttempts;
    await record(transient ? "transient_error" : "permanent_error", { httpStatus: me.httpStatus, errorCode: [me.code, me.subcode].filter(Boolean).join("/") || undefined, message: me.message });
    if (me.tokenProblem) {
      await prisma.socialAccount.update({ where: { id: account.id }, data: { status: "EXPIRED", lastHealthMessage: me.message, lastHealthCheckAt: new Date() } });
    }
    if (transient && !exhausted) {
      const runAt = new Date(Date.now() + (me.code === 9007 ? 60_000 : backoffMs(fresh.attempts)));
      await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "RETRY_WAIT", runAt, leaseUntil: null, lastError: me.message, errorClass: "transient" } });
      logger.warn({ jobId, attempt: fresh.attempts, runAt, err: me.message }, "publish failed, will retry");
      return "retry";
    }
    await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "FAILED", leaseUntil: null, lastError: me.message, errorClass: transient ? "transient_exhausted" : "permanent" } });
    await refreshPostStatus(job.postId);
    await notify({
      event: "publish_failed", severity: "critical",
      title: `Publishing failed: ${job.post.title} (${job.platform === "FACEBOOK" ? "Facebook" : "Instagram"})`,
      body: `Scheduled for ${formatIst(job.scheduledAt)}. ${transient ? `Gave up after ${fresh.attempts} attempts` : "Permanent error"}: ${me.message}\nThe post is in the Failed queue in Publishing Logs, where you can retry it.`,
      data: { jobId, postId: job.postId },
    });
    return "failed";
  }
}

export async function retryJob(jobId: string): Promise<PublishingJob> {
  await prisma.publishingJob.updateMany({ where: { id: jobId, platform: "FACEBOOK", status: "FAILED", externalId: null }, data: { containerId: null } });
  const now = new Date();
  // scheduledAt moves too, so the late-post and stale-retry checks count from the retry, not the original slot.
  const job = await prisma.publishingJob.update({ where: { id: jobId }, data: { status: "RETRY_WAIT", runAt: now, scheduledAt: now, leaseUntil: null, lastError: null, maxAttempts: { increment: 3 } } });
  await prisma.contentPost.updateMany({ where: { id: job.postId, status: { in: ["FAILED", "CANCELLED"] } }, data: { status: "SCHEDULED" } });
  return job;
}
