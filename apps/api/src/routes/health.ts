import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/db.js";
import { redis } from "../lib/redis.js";
import { env } from "../config/env.js";
import { requireAuth } from "../auth/session.js";
import { workerStatus } from "./dashboard.js";
import { MEDIA_ROOT } from "../lib/storage.js";
import { statfs } from "node:fs/promises";
import { spawn } from "node:child_process";

async function check<T>(fn: () => Promise<T>): Promise<{ ok: boolean; ms: number; detail?: T; error?: string }> {
  const t = Date.now();
  try {
    const detail = await fn();
    return { ok: true, ms: Date.now() - t, detail };
  } catch (err) {
    return { ok: false, ms: Date.now() - t, error: (err as Error).message };
  }
}

function ffmpegVersion(): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-version"]);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out.split("\n")[0] ?? "ffmpeg") : reject(new Error(`ffmpeg exited ${code}`))));
  });
}

export async function healthRoutes(app: FastifyInstance) {
  /** Liveness for Docker: the process is up. */
  app.get("/live", async () => ({ ok: true }));

  /** Readiness for Docker/monitoring: DB and Redis reachable. No secrets, no auth. */
  app.get("/", async (_req, reply) => {
    const [db, cache] = await Promise.all([check(() => prisma.$queryRaw`SELECT 1`), check(() => redis().ping())]);
    const ok = db.ok && cache.ok;
    return reply.code(ok ? 200 : 503).send({ ok, db: db.ok, redis: cache.ok });
  });

  /** Detailed health for the dashboard. */
  app.get("/details", { preHandler: requireAuth() }, async () => {
    const [db, cache, worker, ffmpeg, disk] = await Promise.all([
      check(() => prisma.$queryRaw`SELECT 1`),
      check(() => redis().ping()),
      workerStatus(),
      check(ffmpegVersion),
      check(async () => {
        const s = await statfs(MEDIA_ROOT);
        return { freeGb: Math.round((s.bavail * s.bsize) / 1e9 * 10) / 10, totalGb: Math.round((s.blocks * s.bsize) / 1e9 * 10) / 10 };
      }),
    ]);
    // Instagram downloads every image/video from PUBLIC_BASE_URL, so it must be reachable from the internet.
    const publicUrl = await check(async () => {
      const r = await fetch(`${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/api/health/live`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return "reachable";
    });
    const [queuedJobs, runningJobs] = await Promise.all([prisma.publishingJob.count({ where: { status: { in: ["SCHEDULED", "QUEUED", "RETRY_WAIT"] } } }), prisma.publishingJob.count({ where: { status: "RUNNING" } })]);
    return {
      db, redis: cache, worker, ffmpeg, disk,
      meta: { mode: env.META_MODE, graphVersion: env.META_GRAPH_VERSION, appConfigured: !!(env.META_APP_ID && env.META_APP_SECRET) },
      publicBaseUrl: env.PUBLIC_BASE_URL,
      publicUrlIsHttps: env.PUBLIC_BASE_URL.startsWith("https://"),
      publicUrl,
      email: !!env.SMTP_HOST,
      jobs: { waiting: queuedJobs, running: runningJobs },
      version: process.env.APP_VERSION ?? "dev",
      uptimeSec: Math.round(process.uptime()),
    };
  });
}
