import { Queue } from "bullmq";
import { createRedis } from "../lib/redis.js";
import { prisma } from "../lib/db.js";
import { currentOrgId, hasOrgContext } from "../lib/tenant.js";

export const QUEUE = { publish: "publish", generate: "generate", system: "system" } as const;

let queues: Record<keyof typeof QUEUE, Queue> | null = null;

export function getQueues() {
  if (!queues) {
    const connection = createRedis();
    queues = {
      publish: new Queue(QUEUE.publish, { connection, defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 1000, attempts: 1 } }),
      generate: new Queue(QUEUE.generate, { connection, defaultJobOptions: { removeOnComplete: 500, removeOnFail: 500, attempts: 3, backoff: { type: "exponential", delay: 60_000 } } }),
      system: new Queue(QUEUE.system, { connection, defaultJobOptions: { removeOnComplete: 200, removeOnFail: 200, attempts: 1 } }),
    };
  }
  return queues;
}

/** BullMQ jobId dedupes enqueue: the same publishing job + attempt can only be queued once. */
export async function enqueuePublish(jobId: string, attempt: number) {
  await getQueues().publish.add("publish", { jobId }, { jobId: `pub-${jobId}-${attempt}` });
}

/**
 * Generation is the heavy work (AI calls, images, video). The worker takes jobs by priority, so an organization
 * that already has many posts waiting doesn't hold up another organization's single post: each job's priority is
 * how many of its own organization's posts are already being generated (fewer = sooner).
 */
export async function enqueueGenerate(postId: string, opts: { userId?: string; regenerate?: boolean } = {}) {
  const waiting = await prisma.contentPost.count({ where: { status: "GENERATING", id: { not: postId } } }).catch(() => 0);
  await getQueues().generate.add("generate", { postId, ...opts }, { jobId: `gen-${postId}-${Date.now()}`, priority: Math.min(1 + waiting, 2_000_000) });
}

export async function enqueueSystem(task: string, data: Record<string, unknown> = {}) {
  // Started from the dashboard: run only for the organization that asked.
  const withOrgId = task === "sync_schedules" || data.orgId || !hasOrgContext() ? data : { ...data, orgId: currentOrgId() };
  await getQueues().system.add(task, withOrgId, { jobId: `${task}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });
}
