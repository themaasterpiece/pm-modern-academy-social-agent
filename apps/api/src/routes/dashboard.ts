import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../auth/session.js";
import { getSettings } from "../lib/settings.js";
import { istNow } from "../lib/time.js";

export async function workerStatus() {
  const hb = await prisma.systemSetting.findUnique({ where: { key: "worker_heartbeat" } });
  const at = (hb?.value as { at?: string } | null)?.at;
  const ageSec = at ? Math.round((Date.now() - new Date(at).getTime()) / 1000) : null;
  return { lastHeartbeat: at ?? null, ageSec, alive: ageSec != null && ageSec < 120 };
}

export async function dashboardRoutes(app: FastifyInstance) {
  app.get("/", { preHandler: requireAuth("dashboard:view") }, async () => {
    const now = istNow();
    const dayStart = now.startOf("day").toJSDate();
    const dayEnd = now.endOf("day").toJSDate();
    const weekEnd = now.plus({ days: 7 }).endOf("day").toJSDate();
    const monthStart = now.startOf("month").toJSDate();
    const last7 = now.minus({ days: 7 }).toJSDate();

    const [settings, today, upcoming, pendingApproval, failedJobs, heldJobs, accounts, aiMonth, unread, enquiriesMonth, published7, snapshots7, recentActivity, worker] = await Promise.all([
      getSettings(),
      prisma.contentPost.findMany({ where: { scheduledAt: { gte: dayStart, lte: dayEnd }, status: { notIn: ["CANCELLED", "REJECTED"] } }, orderBy: { scheduledAt: "asc" }, select: { id: true, title: true, format: true, platforms: true, status: true, scheduledAt: true, category: true } }),
      prisma.contentPost.count({ where: { scheduledAt: { gt: dayEnd, lte: weekEnd }, status: { in: ["SCHEDULED", "APPROVED", "PENDING_APPROVAL", "DRAFT", "GENERATING"] } } }),
      prisma.contentPost.count({ where: { status: "PENDING_APPROVAL" } }),
      prisma.publishingJob.count({ where: { status: { in: ["FAILED", "MISSED"] }, updatedAt: { gte: last7 } } }),
      prisma.publishingJob.count({ where: { status: "HELD" } }),
      prisma.socialAccount.findMany({ where: { active: true }, select: { id: true, platform: true, name: true, username: true, status: true, followers: true, lastHealthCheckAt: true, lastHealthMessage: true, tokens: { select: { expiresAt: true }, orderBy: { createdAt: "desc" }, take: 1 } } }),
      prisma.aiUsage.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { costUsd: true }, _count: { _all: true } }),
      prisma.notification.count({ where: { readAt: null } }),
      prisma.enquiry.count({ where: { receivedAt: { gte: monthStart } } }),
      prisma.publishingJob.count({ where: { status: "SUCCEEDED", publishedAt: { gte: last7 } } }),
      prisma.analyticsSnapshot.aggregate({ where: { scope: "post", capturedAt: { gte: last7 } }, _sum: { reach: true, likes: true, comments: true, shares: true, saves: true, views: true } }),
      prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 10, include: { user: { select: { name: true } } } }),
      workerStatus(),
    ]);

    const alerts: { severity: "info" | "warning" | "critical"; message: string; link?: string }[] = [];
    if (settings.publishingStopped) alerts.push({ severity: "critical", message: `Publishing is stopped: ${settings.publishingStoppedReason ?? ""}`, link: "/publishing" });
    if (!worker.alive) alerts.push({ severity: "critical", message: "The background worker is not running. Nothing will be generated or published.", link: "/settings/health" });
    if (!accounts.length) alerts.push({ severity: "warning", message: "Facebook and Instagram are not connected yet. Posts will wait (HELD) until you connect them.", link: "/integrations" });
    for (const a of accounts) if (a.status !== "CONNECTED") alerts.push({ severity: a.status === "EXPIRED" || a.status === "ERROR" ? "critical" : "warning", message: `${a.platform === "FACEBOOK" ? "Facebook" : "Instagram"} (${a.name}): ${a.status.toLowerCase().replace("_", " ")}`, link: "/integrations" });
    if (failedJobs) alerts.push({ severity: "warning", message: `${failedJobs} post(s) failed or were missed in the last 7 days`, link: "/publishing" });
    if (pendingApproval) alerts.push({ severity: "info", message: `${pendingApproval} post(s) waiting for approval`, link: "/approvals" });

    return {
      now: now.toISO(),
      operatingMode: settings.operatingMode,
      publishingStopped: settings.publishingStopped,
      publishingStoppedReason: settings.publishingStoppedReason,
      today,
      counts: { upcoming7d: upcoming, pendingApproval, failed7d: failedJobs, held: heldJobs, published7d: published7, unreadNotifications: unread, enquiriesThisMonth: enquiriesMonth },
      engagement7d: snapshots7._sum,
      accounts: accounts.map(({ tokens, ...a }) => ({ ...a, tokenExpiresAt: tokens[0]?.expiresAt ?? null })),
      ai: { monthCostUsd: aiMonth._sum.costUsd ?? 0, monthCalls: aiMonth._count._all },
      worker,
      alerts,
      recentActivity,
    };
  });
}
