import { prisma } from "../lib/db.js";
import { getSettings } from "../lib/settings.js";
import { badRequest } from "../lib/errors.js";
import type { ContentPost, Platform, PostFormat } from "../generated/prisma/client.js";

export const SUPPORTED: Record<Platform, PostFormat[]> = {
  FACEBOOK: ["IMAGE", "CAROUSEL", "REEL", "STORY"],
  INSTAGRAM: ["IMAGE", "CAROUSEL", "REEL", "STORY"],
};

export const idempotencyKey = (postId: string, platform: Platform, format: PostFormat) => `${postId}:${platform}:${format}`;

/** Create (or refresh) one publishing job per platform. Unique idempotency keys make this safe to call repeatedly. */
export async function schedulePublishing(postId: string): Promise<ContentPost> {
  const post = await prisma.contentPost.findUniqueOrThrow({ where: { id: postId } });
  if (!post.scheduledAt) throw badRequest("Post has no scheduled time");
  if (["REJECTED", "CANCELLED", "PUBLISHED"].includes(post.status)) throw badRequest(`Cannot schedule a ${post.status.toLowerCase()} post`);
  if (post.safetyStatus === "blocked") throw badRequest("Post is blocked by the safety policy");
  const settings = await getSettings();
  const finals = await prisma.postMedia.count({ where: { postId, role: "final" } });
  if (!finals) throw badRequest("Post has no final creative yet");

  for (const platform of post.platforms) {
    if (!SUPPORTED[platform].includes(post.format)) continue;
    const key = idempotencyKey(post.id, platform, post.format);
    const account = await prisma.socialAccount.findFirst({ where: { platform, active: true } });
    const existing = await prisma.publishingJob.findUnique({ where: { idempotencyKey: key } });
    if (existing) {
      if (["SUCCEEDED", "RUNNING", "QUEUED"].includes(existing.status)) continue;
      await prisma.publishingJob.update({
        where: { id: existing.id },
        data: { status: "SCHEDULED", scheduledAt: post.scheduledAt, runAt: post.scheduledAt, lastError: null, errorClass: null, socialAccountId: account?.id ?? existing.socialAccountId, maxAttempts: settings.maxPublishAttempts },
      });
    } else {
      await prisma.publishingJob.create({
        data: { postId, platform, format: post.format, idempotencyKey: key, scheduledAt: post.scheduledAt, runAt: post.scheduledAt, socialAccountId: account?.id, maxAttempts: settings.maxPublishAttempts },
      });
    }
  }
  return prisma.contentPost.update({ where: { id: postId }, data: { status: "SCHEDULED" } });
}

export async function cancelPublishing(postId: string) {
  await prisma.publishingJob.updateMany({
    where: { postId, status: { in: ["SCHEDULED", "RETRY_WAIT", "HELD", "MISSED", "FAILED"] } },
    data: { status: "CANCELLED" },
  });
}

export async function reschedule(postId: string, at: Date) {
  await prisma.contentPost.update({ where: { id: postId }, data: { scheduledAt: at } });
  // A failed Facebook Reel may hold a video id whose upload never finished: start a fresh upload instead.
  await prisma.publishingJob.updateMany({ where: { postId, platform: "FACEBOOK", externalId: null, status: { in: ["FAILED", "MISSED", "CANCELLED"] } }, data: { containerId: null } });
  await prisma.publishingJob.updateMany({
    where: { postId, status: { in: ["SCHEDULED", "RETRY_WAIT", "HELD", "MISSED", "FAILED", "CANCELLED"] } },
    data: { scheduledAt: at, runAt: at, status: "SCHEDULED", attempts: 0, lastError: null },
  });
}
