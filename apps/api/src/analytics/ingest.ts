import { prisma } from "../lib/db.js";
import { logger } from "../lib/logger.js";
import { istNow, toIst } from "../lib/time.js";
import { graph, MetaError } from "../meta/graph.js";
import { pageToken, tokenParams } from "../meta/oauth.js";
import type { Platform, PostFormat } from "../generated/prisma/client.js";

type Metrics = Partial<Record<"reach" | "impressions" | "views" | "likes" | "comments" | "shares" | "saves" | "profileVisits" | "websiteClicks" | "avgWatchTimeMs" | "totalWatchTimeMs" | "followers", number>>;

const IG_METRICS: Record<PostFormat, string[]> = {
  IMAGE: ["reach", "likes", "comments", "shares", "saved", "views", "profile_visits"],
  CAROUSEL: ["reach", "likes", "comments", "shares", "saved", "views"],
  REEL: ["reach", "likes", "comments", "shares", "saved", "views", "ig_reels_avg_watch_time", "ig_reels_video_view_total_time"],
  STORY: ["reach", "views", "replies"],
};
const FB_METRICS = ["post_impressions_unique", "post_impressions", "post_clicks", "post_media_view"];

async function insights(id: string, metrics: string[], token: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const parse = (data: { name: string; values?: { value: unknown }[]; total_value?: { value: number } }[]) => {
    for (const m of data ?? []) {
      const v = m.total_value?.value ?? m.values?.[0]?.value;
      if (typeof v === "number") out[m.name] = v;
      else if (v && typeof v === "object") out[m.name] = Object.values(v as Record<string, number>).reduce((a, b) => a + (Number(b) || 0), 0);
    }
  };
  try {
    const r = await graph.get<{ data: { name: string; values?: { value: unknown }[] }[] }>(`${id}/insights`, { metric: metrics.join(","), ...tokenParams(token) });
    parse(r.data);
  } catch (err) {
    // A deprecated/unsupported metric fails the whole request — fall back to one metric at a time.
    if (err instanceof MetaError && err.code === 100) {
      for (const m of metrics) {
        try {
          const r = await graph.get<{ data: { name: string; values?: { value: unknown }[] }[] }>(`${id}/insights`, { metric: m, ...tokenParams(token) });
          parse(r.data);
        } catch {
          /* metric unavailable for this media */
        }
      }
    } else throw err;
  }
  return out;
}

function toMetrics(platform: Platform, raw: Record<string, number>, fields: Record<string, unknown> = {}): Metrics {
  if (platform === "INSTAGRAM") {
    return {
      reach: raw.reach, views: raw.views, likes: raw.likes ?? (fields.like_count as number | undefined), comments: raw.comments ?? (fields.comments_count as number | undefined),
      shares: raw.shares, saves: raw.saved, profileVisits: raw.profile_visits, avgWatchTimeMs: raw.ig_reels_avg_watch_time, totalWatchTimeMs: raw.ig_reels_video_view_total_time,
    };
  }
  const f = fields as { shares?: { count?: number }; comments?: { summary?: { total_count?: number } }; reactions?: { summary?: { total_count?: number } } };
  return {
    reach: raw.post_impressions_unique, impressions: raw.post_impressions, views: raw.post_media_view, websiteClicks: raw.post_clicks,
    likes: f.reactions?.summary?.total_count, comments: f.comments?.summary?.total_count, shares: f.shares?.count,
  };
}

export function engagementRate(m: Metrics): number | null {
  const interactions = (m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saves ?? 0);
  const base = m.reach ?? m.views ?? m.impressions;
  return base ? Math.round((interactions / base) * 10000) / 10000 : null;
}

/** Pull insights for posts published in the last `days` days and store today's snapshot (never overwrites other days). */
export async function ingestPostInsights(days = 30): Promise<number> {
  const since = new Date(Date.now() - days * 86400_000);
  const jobs = await prisma.publishingJob.findMany({ where: { status: "SUCCEEDED", externalId: { not: null }, publishedAt: { gte: since } }, include: { socialAccount: true } });
  const today = istNow().startOf("day").toISODate()!;
  let n = 0;
  for (const j of jobs) {
    if (!j.socialAccount) continue;
    try {
      const token = await pageToken(j.socialAccount.id);
      let raw: Record<string, number> = {};
      let fields: Record<string, unknown> = {};
      if (j.platform === "INSTAGRAM") {
        raw = await insights(j.externalId!, IG_METRICS[j.format], token);
        fields = await graph.get(j.externalId!, { fields: "like_count,comments_count", ...tokenParams(token) }).catch(() => ({}));
      } else {
        raw = await insights(j.externalId!, FB_METRICS, token).catch(() => ({}));
        fields = await graph.get(j.externalId!, { fields: "shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)", ...tokenParams(token) }).catch(() => ({}));
      }
      const m = toMetrics(j.platform, raw, fields);
      const data = { ...m, engagementRate: engagementRate(m), raw: { ...raw, fields } as object, postId: j.postId, capturedAt: new Date() };
      await prisma.analyticsSnapshot.upsert({
        where: { scope_period_periodStart_platform_externalId: { scope: "post", period: "daily", periodStart: new Date(today), platform: j.platform, externalId: j.externalId! } },
        create: { scope: "post", period: "daily", periodStart: new Date(today), platform: j.platform, externalId: j.externalId!, ...data },
        update: data,
      });
      n++;
    } catch (err) {
      logger.warn({ jobId: j.id, err: (err as Error).message }, "insights fetch failed");
    }
  }
  return n;
}

/** Account-level daily snapshot (followers, reach, profile visits, website clicks). */
export async function ingestAccountInsights(): Promise<number> {
  const today = istNow().startOf("day");
  const accounts = await prisma.socialAccount.findMany({ where: { active: true, status: { in: ["CONNECTED", "EXPIRING"] } } });
  let n = 0;
  for (const a of accounts) {
    try {
      const token = await pageToken(a.id);
      const info = await graph.get<{ followers_count?: number; fan_count?: number }>(a.externalId, { fields: a.platform === "INSTAGRAM" ? "followers_count,media_count" : "followers_count,fan_count", ...tokenParams(token) });
      const followers = info.followers_count ?? info.fan_count ?? null;
      let raw: Record<string, number> = {};
      if (a.platform === "INSTAGRAM") {
        raw = await graph
          .get<{ data: { name: string; total_value?: { value: number } }[] }>(`${a.externalId}/insights`, { metric: "reach,profile_views,website_clicks,accounts_engaged", period: "day", metric_type: "total_value", ...tokenParams(token) })
          .then((r) => Object.fromEntries((r.data ?? []).map((d) => [d.name, d.total_value?.value ?? 0])))
          .catch(() => ({}));
      } else {
        raw = await insights(a.externalId, ["page_impressions_unique", "page_post_engagements", "page_views_total"], token).catch(() => ({}));
      }
      const prev = await prisma.analyticsSnapshot.findFirst({ where: { scope: "account", period: "daily", platform: a.platform, externalId: a.externalId, periodStart: { lt: new Date(today.toISODate()!) } }, orderBy: { periodStart: "desc" } });
      const data = {
        followers, followerDelta: followers != null && prev?.followers != null ? followers - prev.followers : null,
        reach: raw.reach ?? raw.page_impressions_unique, profileVisits: raw.profile_views ?? raw.page_views_total, websiteClicks: raw.website_clicks,
        raw: raw as object, capturedAt: new Date(),
      };
      await prisma.analyticsSnapshot.upsert({
        where: { scope_period_periodStart_platform_externalId: { scope: "account", period: "daily", periodStart: new Date(today.toISODate()!), platform: a.platform, externalId: a.externalId } },
        create: { scope: "account", period: "daily", periodStart: new Date(today.toISODate()!), platform: a.platform, externalId: a.externalId, ...data },
        update: data,
      });
      if (followers != null) await prisma.socialAccount.update({ where: { id: a.id }, data: { followers } });
      n++;
    } catch (err) {
      logger.warn({ account: a.id, err: (err as Error).message }, "account insights failed");
    }
  }
  return n;
}

/** Monthly snapshots built from the daily ones (latest value per post/account in the month). Idempotent. */
export async function monthlyRollup(month?: string): Promise<number> {
  const m = month ? toIst(new Date(`${month}-01T00:00:00+05:30`)) : istNow().minus({ months: 1 });
  const start = m.startOf("month"), end = m.endOf("month");
  const dailies = await prisma.analyticsSnapshot.findMany({ where: { period: "daily", periodStart: { gte: new Date(start.toISODate()!), lte: new Date(end.toISODate()!) } }, orderBy: { periodStart: "asc" } });
  const latest = new Map<string, (typeof dailies)[number]>();
  const reachSum = new Map<string, number>();
  for (const d of dailies) {
    const k = `${d.scope}|${d.platform}|${d.externalId}`;
    latest.set(k, d);
    if (d.scope === "account") reachSum.set(k, (reachSum.get(k) ?? 0) + (d.reach ?? 0));
  }
  let n = 0;
  for (const [k, d] of latest) {
    const { id: _id, capturedAt: _c, period: _p, periodStart: _ps, raw, ...rest } = d;
    const data = { ...rest, raw: (raw ?? undefined) as object | undefined, reach: d.scope === "account" ? reachSum.get(k) ?? d.reach : d.reach, capturedAt: new Date() };
    await prisma.analyticsSnapshot.upsert({
      where: { scope_period_periodStart_platform_externalId: { scope: d.scope, period: "monthly", periodStart: new Date(start.toISODate()!), platform: d.platform, externalId: d.externalId } },
      create: { ...data, period: "monthly", periodStart: new Date(start.toISODate()!) },
      update: data,
    });
    n++;
  }
  return n;
}

/** Latest snapshot per published post (used by dashboards and the weekly review). */
export async function latestPostMetrics(sinceDays = 90) {
  const rows = await prisma.analyticsSnapshot.findMany({
    where: { scope: "post", period: "daily", periodStart: { gte: new Date(Date.now() - sinceDays * 86400_000) } },
    orderBy: { periodStart: "desc" },
    include: { post: { select: { id: true, title: true, category: true, format: true, hook: true, cta: true, scheduledAt: true, language: true, aiMeta: true, publishedAt: true } } },
  });
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = `${r.platform}|${r.externalId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
