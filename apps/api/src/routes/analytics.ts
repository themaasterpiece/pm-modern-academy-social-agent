import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../auth/session.js";
import { toIst } from "../lib/time.js";
import { latestPostMetrics } from "../analytics/ingest.js";
import { enqueueSystem } from "../jobs/queues.js";
import { parse } from "./_util.js";

export async function analyticsRoutes(app: FastifyInstance) {
  app.get("/overview", { preHandler: requireAuth() }, async (req) => {
    const { days } = parse(z.object({ days: z.coerce.number().min(7).max(365).default(30) }), req.query);
    const since = new Date(Date.now() - days * 86400_000);
    const [statusCounts, published, metrics, accountDaily, enquiries, clicks, failed] = await Promise.all([
      prisma.contentPost.groupBy({ by: ["status"], _count: true }),
      prisma.publishingJob.findMany({ where: { status: "SUCCEEDED", publishedAt: { gte: since } }, select: { platform: true, publishedAt: true, format: true } }),
      latestPostMetrics(days),
      prisma.analyticsSnapshot.findMany({ where: { scope: "account", period: "daily", periodStart: { gte: since } }, orderBy: { periodStart: "asc" } }),
      prisma.enquiry.findMany({ where: { receivedAt: { gte: since } }, select: { receivedAt: true, source: true, postId: true, visitBooked: true, converted: true } }),
      prisma.linkClick.count({ where: { at: { gte: since } } }),
      prisma.publishingJob.count({ where: { status: { in: ["FAILED", "MISSED"] }, updatedAt: { gte: since } } }),
    ]);
    const sum = (k: "reach" | "views" | "likes" | "comments" | "shares" | "saves" | "profileVisits" | "websiteClicks") => metrics.reduce((a, m) => a + (m[k] ?? 0), 0);
    const ers = metrics.map((m) => m.engagementRate).filter((x): x is number => x != null);
    const byKey = <K extends string>(key: (m: (typeof metrics)[number]) => K) => {
      const map = new Map<K, { posts: number; reach: number; er: number; n: number }>();
      for (const m of metrics) {
        const k = key(m);
        const g = map.get(k) ?? { posts: 0, reach: 0, er: 0, n: 0 };
        g.posts++; g.reach += m.reach ?? 0;
        if (m.engagementRate != null) { g.er += m.engagementRate; g.n++; }
        map.set(k, g);
      }
      return [...map.entries()].map(([k, g]) => ({ key: k, posts: g.posts, reach: g.reach, avgEngagementRate: g.n ? g.er / g.n : 0 }));
    };
    const ranked = [...metrics].filter((m) => m.post).sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0));
    const toRow = (m: (typeof metrics)[number]) => ({ postId: m.postId, title: m.post?.title, platform: m.platform, category: m.post?.category, format: m.post?.format, reach: m.reach, engagementRate: m.engagementRate, views: m.views, avgWatchTimeMs: m.avgWatchTimeMs });
    const followers = (platform: string) => accountDaily.filter((a) => a.platform === platform).map((a) => ({ date: a.periodStart.toISOString().slice(0, 10), followers: a.followers, reach: a.reach }));
    const enqByDay = new Map<string, number>();
    for (const e of enquiries) { const d = toIst(e.receivedAt).toISODate()!; enqByDay.set(d, (enqByDay.get(d) ?? 0) + 1); }
    return {
      days, statusCounts: Object.fromEntries(statusCounts.map((s) => [s.status, s._count])),
      publishedCount: published.length, failedCount: failed,
      totals: { reach: sum("reach"), views: sum("views"), likes: sum("likes"), comments: sum("comments"), shares: sum("shares"), saves: sum("saves"), profileVisits: sum("profileVisits"), websiteClicks: sum("websiteClicks") + clicks, trackedLinkClicks: clicks, avgEngagementRate: ers.length ? ers.reduce((a, b) => a + b, 0) / ers.length : 0 },
      byPlatform: byKey((m) => m.platform), byCategory: byKey((m) => m.post?.category ?? "UNKNOWN"), byFormat: byKey((m) => m.post?.format ?? "UNKNOWN"),
      byTime: byKey((m) => (m.post?.scheduledAt ? toIst(m.post.scheduledAt).toFormat("HH:mm") : "—")),
      reels: metrics.filter((m) => m.post?.format === "REEL").map(toRow),
      best: ranked.slice(0, 5).map(toRow), worst: ranked.slice(-5).reverse().map(toRow),
      followers: { FACEBOOK: followers("FACEBOOK"), INSTAGRAM: followers("INSTAGRAM") },
      enquiries: { total: enquiries.length, visitsBooked: enquiries.filter((e) => e.visitBooked).length, converted: enquiries.filter((e) => e.converted).length, fromSocial: enquiries.filter((e) => e.postId || ["facebook", "instagram"].includes(e.source)).length, byDay: [...enqByDay.entries()].map(([date, count]) => ({ date, count })), bySource: Object.entries(enquiries.reduce<Record<string, number>>((a, e) => ((a[e.source] = (a[e.source] ?? 0) + 1), a), {})).map(([source, count]) => ({ source, count })) },
    };
  });

  app.get("/insights", { preHandler: requireAuth() }, async () => prisma.strategyInsight.findMany({ orderBy: { weekStart: "desc" }, take: 20 }));
  app.get("/snapshots", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ period: z.enum(["daily", "monthly"]).default("daily"), scope: z.enum(["post", "account"]).default("account"), take: z.coerce.number().max(500).default(120) }), req.query);
    return prisma.analyticsSnapshot.findMany({ where: { period: q.period, scope: q.scope }, orderBy: { periodStart: "desc" }, take: q.take });
  });
  app.post("/ingest", { preHandler: requireAuth("settings:edit") }, async () => { await enqueueSystem("analytics_ingest"); return { queued: true }; });
  app.post("/review", { preHandler: requireAuth("settings:edit") }, async () => { await enqueueSystem("weekly_review"); return { queued: true }; });
}
