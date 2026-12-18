import { prisma } from "../lib/db.js";
import { publicUrl } from "../lib/storage.js";
import { toIst } from "../lib/time.js";
import { notify } from "../notify/index.js";
import { cancelPublishing } from "../scheduler/schedule.js";

/**
 * Approval-day rules (Ravi, 15 Dec):
 * - All of a day's posts are written together and sent for approval as one bundle, well before (and at least
 *   2 hours before) the day's first post.
 * - A post that isn't approved by its own time is skipped, never published late. Approving later still lets
 *   the day's later posts go out on time.
 */

const FORMAT_WORD: Record<string, string> = { IMAGE: "Image", CAROUSEL: "Carousel", REEL: "Reel", STORY: "Story" };
const LIVE = { notIn: ["CANCELLED", "REJECTED"] as ("CANCELLED" | "REJECTED")[] };

export const istDayKey = (d: Date) => toIst(d).toISODate()!;
const time = (d: Date) => toIst(d).toFormat("h:mm a");

function dayRange(key: string) {
  const start = toIst(new Date(`${key}T12:00:00+05:30`)).startOf("day");
  return { gte: start.toUTC().toJSDate(), lt: start.plus({ days: 1 }).toUTC().toJSDate() };
}

/**
 * Posts to generate now: every draft on a day whose FIRST post is inside the generate-ahead window, so a day's
 * posts are all ready together (a 7 pm post is written along with that day's 7:30 am one).
 */
export async function draftsDueForGeneration(aheadHours: number, take = 10, opts: { pro?: boolean } = {}) {
  const now = Date.now();
  const until = new Date(now + aheadHours * 3600_000);
  const soon = new Date(now + 5 * 60_000);
  const candidates = await prisma.contentPost.findMany({
    // Pro posts (proJobId) are made by Pro Studio, never by the everyday generator.
    where: opts.pro
      ? { scheduledAt: { gte: soon, lte: new Date(until.getTime() + 24 * 3600_000) }, status: "DRAFT", proJobId: { not: null } }
      : { scheduledAt: { gte: soon, lte: new Date(until.getTime() + 24 * 3600_000) }, proJobId: null, OR: [{ status: "DRAFT" }, { status: "FAILED", generationAttempts: { lt: 3 }, publishingJobs: { none: {} } }] },
    orderBy: { scheduledAt: "asc" },
  });
  if (!candidates.length) return [];
  const firstOfDay = new Map<string, Date>();
  const live = await prisma.contentPost.findMany({
    where: { scheduledAt: { gte: new Date(now - 24 * 3600_000), lte: new Date(until.getTime() + 24 * 3600_000) }, status: LIVE },
    select: { scheduledAt: true },
  });
  for (const p of live) {
    const k = istDayKey(p.scheduledAt!);
    const cur = firstOfDay.get(k);
    if (!cur || p.scheduledAt! < cur) firstOfDay.set(k, p.scheduledAt!);
  }
  return candidates.filter((p) => (firstOfDay.get(istDayKey(p.scheduledAt!)) ?? p.scheduledAt!) <= until).slice(0, take);
}

/**
 * Called after a post becomes PENDING_APPROVAL. Sends one alert for the whole day once every post of that day
 * is ready. Returns false when the caller should send its usual single-post alert instead (the day's bundle
 * already went out, e.g. after a Regenerate).
 */
export async function notifyDayIfReady(postId: string): Promise<boolean> {
  const post = await prisma.contentPost.findUnique({ where: { id: postId } });
  if (!post?.scheduledAt) return false;
  const key = istDayKey(post.scheduledAt);
  const dedupeKey = `day:${key}`;
  if (await prisma.notification.findFirst({ where: { dedupeKey } })) return false;
  const posts = await prisma.contentPost.findMany({
    where: { scheduledAt: dayRange(key), status: LIVE },
    orderBy: { scheduledAt: "asc" },
    include: { media: { include: { media: true }, orderBy: { position: "asc" } } },
  });
  // Wait for the rest of the day, except Pro plan items not yet being made (they are approved in the monthly plan).
  if (posts.some((p) => (p.status === "DRAFT" && !p.proJobId) || p.status === "GENERATING")) return true;
  const pending = posts.filter((p) => p.status === "PENDING_APPROVAL");
  if (!pending.length) return true;
  const first = pending[0];
  const thumb = first.media.find((m) => m.role === "cover") ?? first.media.find((m) => m.role === "final" && m.media.mimeType.startsWith("image/"));
  const lines = pending.map((p) => `• ${time(p.scheduledAt!)} ${FORMAT_WORD[p.format] ?? "Post"}: ${p.title}`).join("\n");
  const flagged = pending.some((p) => p.safetyStatus !== "passed");
  await notify({
    event: "approval_needed",
    severity: flagged ? "warning" : "info",
    title: `Approve ${toIst(first.scheduledAt!).toFormat("ccc d LLL")} posts: ${pending.length} ready`,
    body: `${lines}\n\nApprove each one before its time. A post not approved by then is skipped.${flagged ? " Some need a check first." : ""}`,
    data: { postId: first.id, url: `/m?day=${key}`, image: thumb ? publicUrl(thumb.media) : undefined },
    dedupeKey,
  });
  return true;
}

/**
 * Runs every 15 minutes: reminds about posts still waiting ~2 hours before their time, and skips posts whose
 * time has passed without approval.
 */
export async function sweepApprovals(now = new Date()): Promise<{ skipped: number; reminded: number }> {
  const late = await prisma.contentPost.findMany({ where: { status: "PENDING_APPROVAL", scheduledAt: { lt: now } } });
  for (const p of late) {
    await cancelPublishing(p.id);
    await prisma.contentPost.update({ where: { id: p.id }, data: { status: "CANCELLED", rejectionReason: `Skipped: not approved before ${time(p.scheduledAt!)} on ${toIst(p.scheduledAt!).toFormat("d LLL")}` } });
    await notify({ event: "system", severity: "warning", title: `Skipped: ${p.title}`, body: `It wasn't approved before ${time(p.scheduledAt!)}, so it was not posted. Later posts still go out if you approve them in time.`, data: { postId: p.id, url: "/m" }, dedupeKey: `skip:${p.id}` });
  }
  const soon = await prisma.contentPost.findMany({
    where: { status: "PENDING_APPROVAL", scheduledAt: { gte: now, lte: new Date(now.getTime() + 2 * 3600_000 + 15 * 60_000) } },
    orderBy: { scheduledAt: "asc" },
  });
  let reminded = 0;
  for (const p of soon) {
    const id = await notify({
      event: "approval_needed", severity: "warning",
      title: `Approve by ${time(p.scheduledAt!)}: ${p.title}`,
      body: `${FORMAT_WORD[p.format] ?? "Post"} still waiting. If it isn't approved by ${time(p.scheduledAt!)} it will be skipped.`,
      data: { postId: p.id, url: `/m?post=${p.id}` },
      dedupeKey: `remind:${p.id}`,
    });
    if (id) reminded++;
  }
  return { skipped: late.length, reminded };
}
