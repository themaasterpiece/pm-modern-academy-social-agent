import { prisma } from "../lib/db.js";

const FIELDS = ["title", "category", "format", "platforms", "status", "language", "brief", "hook", "captionFacebook", "captionInstagram", "hashtags", "cta", "ctaLink", "overlayHeadline", "overlaySubtext", "scheduledAt", "safetyStatus"] as const;

/** Store an immutable snapshot of the post (complete modification history). */
export async function snapshotVersion(postId: string, source: "ai" | "user" | "system", reason?: string, userId?: string) {
  const post = await prisma.contentPost.findUniqueOrThrow({ where: { id: postId }, include: { media: { select: { mediaId: true, role: true, position: true } } } });
  const snapshot: Record<string, unknown> = {};
  for (const f of FIELDS) snapshot[f] = post[f];
  snapshot.media = post.media;
  const last = await prisma.contentVersion.findFirst({ where: { postId }, orderBy: { version: "desc" } });
  const version = (last?.version ?? 0) + 1;
  await prisma.contentVersion.create({ data: { postId, version, source, reason, changedBy: userId, snapshot: JSON.parse(JSON.stringify(snapshot)) } });
  return version;
}
