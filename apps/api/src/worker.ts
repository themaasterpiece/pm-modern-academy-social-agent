import { Worker } from "bullmq";
import { env } from "./config/env.js";
import { prisma } from "./lib/db.js";
import { createRedis } from "./lib/redis.js";
import { logger } from "./lib/logger.js";
import { processJob } from "./scheduler/publisher.js";
import { dispatchTick } from "./scheduler/dispatcher.js";
import { generatePost } from "./content/generator.js";
import { enqueuePublish, getQueues, QUEUE } from "./jobs/queues.js";
import { ensureAutomationRules, runTask } from "./jobs/automation.js";
import { bootstrap } from "./bootstrap.js";
import { limitImageProcessing } from "./lib/resources.js";

process.env.SERVICE_NAME = "pmma-worker";
limitImageProcessing();

async function syncRepeatables() {
  const { system } = getQueues();
  const rules = await prisma.automationRule.findMany();
  const existing = await system.getJobSchedulers();
  for (const s of existing) {
    if (s.key === "dispatch") continue;
    const rule = rules.find((r) => r.key === s.key);
    if (!rule || !rule.enabled || rule.cron !== s.pattern) await system.removeJobScheduler(s.key);
  }
  for (const r of rules.filter((x) => x.enabled)) {
    await system.upsertJobScheduler(r.key, { pattern: r.cron, tz: "Asia/Kolkata" }, { name: r.key, data: {} });
  }
  await system.upsertJobScheduler("dispatch", { every: env.DISPATCH_INTERVAL_SEC * 1000 }, { name: "dispatch", data: {} });
}

async function main() {
  await bootstrap();
  await ensureAutomationRules();
  const connection = createRedis();

  const publishWorker = new Worker(QUEUE.publish, async (job) => processJob(job.data.jobId), { connection, concurrency: env.WORKER_CONCURRENCY, lockDuration: 10 * 60_000 });
  const generateWorker = new Worker(QUEUE.generate, async (job) => {
    const post = await generatePost(job.data.postId, { userId: job.data.userId, regenerate: job.data.regenerate });
    return { status: post.status };
  }, { connection: createRedis(), concurrency: 1, lockDuration: 15 * 60_000 });
  const systemWorker = new Worker(QUEUE.system, async (job) => {
    if (job.name === "dispatch") return dispatchTick(enqueuePublish);
    if (job.name === "sync_schedules") return syncRepeatables();
    return runTask(job.name, job.data);
  }, { connection: createRedis(), concurrency: 2, lockDuration: 30 * 60_000 });

  for (const w of [publishWorker, generateWorker, systemWorker]) {
    w.on("failed", (job, err) => logger.error({ queue: w.name, job: job?.name, id: job?.id, err: err.message }, "job failed"));
  }
  if (!env.DISABLE_REPEATABLE_JOBS) await syncRepeatables();
  // Recover immediately on startup (missed jobs, expired leases, lost queue entries).
  await dispatchTick(enqueuePublish);
  // Pick up schedule edits made in the dashboard.
  setInterval(() => syncRepeatables().catch((err) => logger.error({ err }, "schedule sync failed")), 5 * 60_000).unref();
  await prisma.systemSetting.upsert({ where: { key: "worker_heartbeat" }, create: { key: "worker_heartbeat", value: { at: new Date().toISOString() } }, update: { value: { at: new Date().toISOString() } } });
  setInterval(() => prisma.systemSetting.update({ where: { key: "worker_heartbeat" }, data: { value: { at: new Date().toISOString(), pid: process.pid } } }).catch(() => undefined), 30_000).unref();
  logger.info("worker started");

  const shutdown = async (sig: string) => {
    logger.info({ sig }, "worker shutting down");
    await Promise.allSettled([publishWorker.close(), generateWorker.close(), systemWorker.close()]);
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  logger.fatal({ err }, "worker failed to start");
  process.exit(1);
});
