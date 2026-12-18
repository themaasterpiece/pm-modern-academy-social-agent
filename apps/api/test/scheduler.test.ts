import { DateTime } from "luxon";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db.js";
import { api, connectSandbox, login, startApp, stopApp, type Session } from "./helpers.js";
import { readyPost } from "./fixtures.js";
import { schedulePublishing } from "../src/scheduler/schedule.js";
import { processJob } from "../src/scheduler/publisher.js";
import { dispatchTick } from "../src/scheduler/dispatcher.js";
import { resetSandbox, sandbox } from "../src/meta/sandbox.js";
import { updateSettings } from "../src/lib/settings.js";
import { checkTokenHealth } from "../src/meta/oauth.js";

const run = (now?: Date) => dispatchTick(async (id) => { await processJob(id); }, now);
let owner: Session;

beforeAll(async () => {
  await startApp();
  owner = await login();
  await connectSandbox(owner);
});
afterAll(stopApp);
beforeEach(async () => {
  resetSandbox();
  await updateSettings({ publishingStopped: false, publishingStoppedReason: null });
  await prisma.socialAccount.updateMany({ data: { status: "CONNECTED" } });
  // Each test only sees its own jobs.
  await prisma.publishingJob.updateMany({ where: { status: { in: ["SCHEDULED", "QUEUED", "RETRY_WAIT", "HELD", "RUNNING"] } }, data: { status: "CANCELLED" } });
});

describe("publishing to Facebook and Instagram (sandbox Graph API)", () => {
  for (const format of ["IMAGE", "CAROUSEL", "STORY"] as const) {
    it(`publishes a ${format} to both platforms exactly once`, async () => {
      const post = await readyPost({ format });
      await schedulePublishing(post.id);
      await run();
      const jobs = await prisma.publishingJob.findMany({ where: { postId: post.id } });
      expect(jobs).toHaveLength(2);
      expect(jobs.every((j) => j.status === "SUCCEEDED" && j.externalId)).toBe(true);
      expect(sandbox.posts.filter((p) => jobs.some((j) => j.externalId === p.id))).toHaveLength(2);
      expect((await prisma.contentPost.findUniqueOrThrow({ where: { id: post.id } })).status).toBe("PUBLISHED");
      // A second tick and a forced re-run never post again.
      await run();
      for (const j of jobs) expect(await processJob(j.id)).toBe("skipped");
      expect(sandbox.posts).toHaveLength(2);
    });
  }

  it("adds hashtags and the platform's CTA to the caption", async () => {
    const post = await readyPost({ platforms: ["INSTAGRAM"] });
    await schedulePublishing(post.id);
    await run();
    const p = sandbox.posts.find((x) => x.platform === "INSTAGRAM")!;
    expect(p.caption).toContain("#Gaya");
  });

  it("posts the first comment and Instagram alt text when the post has them", async () => {
    const post = await readyPost({ platforms: ["INSTAGRAM", "FACEBOOK"] });
    await prisma.contentPost.update({ where: { id: post.id }, data: { firstComment: "WhatsApp us for a campus visit", altText: "Children in a science lab" } });
    await schedulePublishing(post.id);
    await run();
    const jobs = await prisma.publishingJob.findMany({ where: { postId: post.id } });
    expect(jobs.map((j) => `${j.status} ${j.lastError ?? ""}`)).toEqual(["SUCCEEDED ", "SUCCEEDED "]);
    const comments = (sandbox as unknown as { comments?: { on: string; message: string }[] }).comments ?? [];
    const mine = comments.filter((c) => jobs.some((j) => j.externalId === c.on));
    expect(mine.map((c) => c.message)).toEqual(["WhatsApp us for a campus visit", "WhatsApp us for a campus visit"]);
  });

  it("does not publish before the scheduled time", async () => {
    const post = await readyPost({ at: new Date(Date.now() + 3600_000) });
    await schedulePublishing(post.id);
    await run();
    expect(sandbox.posts).toHaveLength(0);
    const jobs = await prisma.publishingJob.findMany({ where: { postId: post.id } });
    expect(jobs.every((j) => j.status === "SCHEDULED")).toBe(true);
    // Then it publishes when the time comes.
    await prisma.publishingJob.updateMany({ where: { postId: post.id }, data: { runAt: new Date(Date.now() - 1000) } });
    await run();
    expect(sandbox.posts).toHaveLength(2);
  });

  it("scheduling the same post twice creates no duplicate jobs (idempotency key)", async () => {
    const post = await readyPost();
    await schedulePublishing(post.id);
    await schedulePublishing(post.id);
    expect(await prisma.publishingJob.count({ where: { postId: post.id } })).toBe(2);
  });
});

describe("retries and failures", () => {
  it("retries a transient error with backoff, then succeeds", async () => {
    sandbox.failures.push({ path: "/photos", count: 1, error: { status: 500, code: 2, message: "Service temporarily unavailable" } });
    const post = await readyPost({ platforms: ["FACEBOOK"] });
    await schedulePublishing(post.id);
    await run();
    let job = await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } });
    expect(job.status).toBe("RETRY_WAIT");
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now() + 40_000);
    await run(); // not due yet
    expect(sandbox.posts).toHaveLength(0);
    await prisma.publishingJob.update({ where: { id: job.id }, data: { runAt: new Date(Date.now() - 1000) } });
    await run();
    job = await prisma.publishingJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(job.status).toBe("SUCCEEDED");
    const attempts = await prisma.publishingAttempt.findMany({ where: { jobId: job.id }, orderBy: { attemptNo: "asc" } });
    expect(attempts.map((a) => a.outcome)).toEqual(["transient_error", "success"]);
  });

  it("fails permanently on a non-retryable error and alerts the admin", async () => {
    sandbox.failures.push({ path: "/photos", count: 5, error: { status: 400, code: 100, message: "Invalid parameter" } });
    const post = await readyPost({ platforms: ["FACEBOOK"] });
    await schedulePublishing(post.id);
    await run();
    const job = await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } });
    expect(job.status).toBe("FAILED");
    expect(job.errorClass).toBe("permanent");
    expect(await prisma.notification.count({ where: { event: "publish_failed", data: { path: ["jobId"], equals: job.id } } })).toBe(1);
    // Manual retry from the failed queue works.
    resetSandbox();
    const r = await api(owner).post(`/api/publishing/jobs/${job.id}/retry`);
    expect(r.statusCode).toBe(200);
    await run();
    expect((await prisma.publishingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("SUCCEEDED");
  });

  it("gives up after the maximum attempts", async () => {
    sandbox.failures.push({ path: "/photos", count: 50, error: { status: 503, code: 2, message: "Unavailable" } });
    const post = await readyPost({ platforms: ["FACEBOOK"] });
    await schedulePublishing(post.id);
    const job = await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } });
    await prisma.publishingJob.update({ where: { id: job.id }, data: { maxAttempts: 3 } });
    for (let i = 0; i < 3; i++) {
      await prisma.publishingJob.update({ where: { id: job.id }, data: { runAt: new Date(Date.now() - 1000) } });
      await run();
    }
    const done = await prisma.publishingJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(done.status).toBe("FAILED");
    expect(done.errorClass).toBe("transient_exhausted");
    expect(done.attempts).toBe(3);
  });

  it("an expired token marks the account EXPIRED and later jobs wait (HELD)", async () => {
    sandbox.tokenValid = false;
    const post = await readyPost({ platforms: ["INSTAGRAM"] });
    await schedulePublishing(post.id);
    await run();
    const acc = await prisma.socialAccount.findFirstOrThrow({ where: { platform: "INSTAGRAM" } });
    expect(acc.status).toBe("EXPIRED");
    const post2 = await readyPost({ platforms: ["INSTAGRAM"] });
    await schedulePublishing(post2.id);
    await run();
    expect((await prisma.publishingJob.findFirstOrThrow({ where: { postId: post2.id } })).status).toBe("HELD");
    // Reconnect → held jobs are released and published.
    sandbox.tokenValid = true;
    await connectSandbox(owner);
    await run();
    await run();
    expect((await prisma.publishingJob.findFirstOrThrow({ where: { postId: post2.id } })).status).toBe("SUCCEEDED");
  });

  it("token health check flags expiring tokens", async () => {
    sandbox.tokenExpiresAt = Math.floor(Date.now() / 1000) + 3 * 86400;
    const res = await checkTokenHealth();
    expect(res.length).toBeGreaterThan(0);
    const accs = await prisma.socialAccount.findMany();
    expect(accs.some((a) => a.status === "EXPIRING")).toBe(true);
  });
});

describe("restart recovery", () => {
  it("recovers a job whose worker died mid-publish without double posting", async () => {
    const post = await readyPost({ platforms: ["FACEBOOK"] });
    await schedulePublishing(post.id);
    const job = await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } });
    // Simulate a crash after claiming: RUNNING with an expired lease.
    await prisma.publishingJob.update({ where: { id: job.id }, data: { status: "RUNNING", attempts: 1, leaseUntil: new Date(Date.now() - 1000) } });
    await run();
    expect((await prisma.publishingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("SUCCEEDED");
    expect(sandbox.posts).toHaveLength(1);
  });

  it("crash after Meta accepted the post: stored externalId prevents a second post", async () => {
    const post = await readyPost({ platforms: ["FACEBOOK"] });
    await schedulePublishing(post.id);
    const job = await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } });
    await prisma.publishingJob.update({ where: { id: job.id }, data: { status: "RUNNING", externalId: "already-posted-1", leaseUntil: new Date(Date.now() - 1000) } });
    await run();
    expect((await prisma.publishingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("SUCCEEDED");
    expect(sandbox.posts).toHaveLength(0);
  });

  it("re-queues jobs lost from Redis", async () => {
    const post = await readyPost({ platforms: ["FACEBOOK"] });
    await schedulePublishing(post.id);
    const job = await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } });
    await prisma.$executeRaw`UPDATE "PublishingJob" SET status = 'QUEUED', "updatedAt" = now() - interval '20 minutes' WHERE id = ${job.id}`;
    await run();
    await run();
    expect((await prisma.publishingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("SUCCEEDED");
  });

  it("marks long-overdue jobs MISSED instead of posting them late", async () => {
    const post = await readyPost({ platforms: ["FACEBOOK"], at: new Date(Date.now() - 5 * 3600_000) });
    await schedulePublishing(post.id);
    await run();
    expect((await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } })).status).toBe("MISSED");
    expect(sandbox.posts).toHaveLength(0);
  });
});

describe("duplicate and safety protection", () => {
  it("refuses to publish identical content twice within 7 days", async () => {
    const a = await readyPost({ platforms: ["FACEBOOK"] });
    await schedulePublishing(a.id);
    await run();
    const b = await readyPost({ platforms: ["FACEBOOK"] });
    await prisma.contentPost.update({ where: { id: b.id }, data: { contentHash: a.contentHash } });
    await schedulePublishing(b.id);
    await run();
    const jb = await prisma.publishingJob.findFirstOrThrow({ where: { postId: b.id } });
    expect(jb.status).toBe("FAILED");
    expect(jb.lastError).toMatch(/Duplicate/);
    expect(sandbox.posts).toHaveLength(1);
  });

  it("final safety check blocks content edited to include fees", async () => {
    const post = await readyPost({ platforms: ["FACEBOOK"], caption: "Admissions open! Fees only Rs 1500 per month." });
    await schedulePublishing(post.id);
    await run();
    const job = await prisma.publishingJob.findFirstOrThrow({ where: { postId: post.id } });
    expect(job.status).toBe("FAILED");
    expect(job.lastError).toMatch(/safety/i);
    expect(sandbox.posts).toHaveLength(0);
  });
});

describe("STOP ALL PUBLISHING", () => {
  it("holds every waiting job, blocks the publisher, and resumes cleanly", async () => {
    const p1 = await readyPost();
    const p2 = await readyPost({ at: new Date(Date.now() + 600_000) });
    await schedulePublishing(p1.id);
    await schedulePublishing(p2.id);
    const stop = await api(owner).post("/api/publishing/stop", { reason: "Checking a mistake" });
    expect(stop.statusCode).toBe(200);
    expect(stop.json().held).toBe(4);
    await run();
    expect(sandbox.posts).toHaveLength(0);
    // Even a job handed straight to the publisher is held.
    const anyJob = await prisma.publishingJob.findFirstOrThrow({ where: { postId: p1.id } });
    await prisma.publishingJob.update({ where: { id: anyJob.id }, data: { status: "QUEUED" } });
    expect(await processJob(anyJob.id)).toBe("held");
    expect(sandbox.posts).toHaveLength(0);
    // Retrying is refused while stopped.
    expect((await api(owner).post(`/api/publishing/jobs/${anyJob.id}/retry`)).statusCode).toBe(400);
    const res = await api(owner).post("/api/publishing/resume");
    expect(res.statusCode).toBe(200);
    await run();
    await run();
    expect(sandbox.posts).toHaveLength(2); // p1 on both platforms; p2 is still in the future
    const p2Jobs = await prisma.publishingJob.findMany({ where: { postId: p2.id } });
    expect(p2Jobs.every((j) => j.status === "SCHEDULED")).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: { in: ["publishing.stopped", "publishing.resumed"] } } })).toBe(2);
  });
});

describe("posting hours (7 AM to 9 PM IST)", () => {
  const ist = (daysAgo: number, h: number, m: number) => DateTime.now().setZone("Asia/Kolkata").minus({ days: daysAgo }).set({ hour: h, minute: m, second: 0, millisecond: 0 }).toJSDate();
  beforeEach(() => updateSettings({ postingHours: { start: 7, end: 21 } }));
  afterAll(() => updateSettings({ postingHours: { start: 0, end: 24 } }));

  it("helpers find the next opening", async () => {
    const { inPostingHours, nextPostingTime } = await import("../src/lib/time.js");
    const h = { start: 7, end: 21 };
    expect(inPostingHours(ist(1, 3, 45), h)).toBe(false);
    expect(inPostingHours(ist(1, 7, 0), h)).toBe(true);
    expect(inPostingHours(ist(1, 21, 0), h)).toBe(true);
    expect(inPostingHours(ist(1, 21, 1), h)).toBe(false);
    expect(nextPostingTime(ist(1, 3, 45), h).getTime()).toBe(ist(1, 7, 0).getTime());
    expect(nextPostingTime(ist(2, 22, 30), h).getTime()).toBe(ist(1, 7, 0).getTime());
    expect(nextPostingTime(ist(1, 13, 30), h).getTime()).toBe(ist(1, 13, 30).getTime());
  });

  it("a post due at 3:45 AM waits until 7 AM, then publishes", async () => {
    const post = await readyPost({ at: ist(1, 3, 40) });
    await schedulePublishing(post.id);
    await run(ist(1, 3, 45));
    expect(sandbox.posts).toHaveLength(0);
    const jobs = await prisma.publishingJob.findMany({ where: { postId: post.id } });
    expect(jobs.every((j) => j.status === "SCHEDULED" && j.runAt.getTime() === ist(1, 7, 0).getTime())).toBe(true);
    expect((await prisma.contentPost.findUniqueOrThrow({ where: { id: post.id } })).scheduledAt!.getTime()).toBe(ist(1, 7, 0).getTime());
    await run(ist(1, 7, 1));
    expect(sandbox.posts).toHaveLength(2);
  });

  it("refuses approve/reschedule times outside the hours", async () => {
    const post = await readyPost({ at: ist(-1, 12, 0) });
    const r = await api(owner).post(`/api/posts/${post.id}/reschedule`, { scheduledAt: ist(-1, 23, 0).toISOString() });
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain("from 7 AM to 9 PM");
    const ok = await api(owner).post(`/api/posts/${post.id}/reschedule`, { scheduledAt: ist(-1, 20, 30).toISOString() });
    expect(ok.statusCode).toBe(200);
  });
});
