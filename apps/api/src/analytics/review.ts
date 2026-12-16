import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import { getSettings, updateSettings, type CategoryMix } from "../lib/settings.js";
import { istNow, toIst } from "../lib/time.js";
import { notify } from "../notify/index.js";
import { latestPostMetrics } from "./ingest.js";
import { currentOrgId } from "../lib/tenant.js";

interface Group { key: string; posts: number; avgEngagement: number; avgReach: number; enquiries: number }

function groupBy<T>(rows: T[], key: (r: T) => string, er: (r: T) => number | null, reach: (r: T) => number | null, enq: (r: T) => number): Group[] {
  const m = new Map<string, { n: number; e: number; en: number; r: number; rn: number; q: number }>();
  for (const r of rows) {
    const k = key(r);
    const g = m.get(k) ?? { n: 0, e: 0, en: 0, r: 0, rn: 0, q: 0 };
    g.n++;
    const e = er(r);
    if (e != null) { g.e += e; g.en++; }
    const rc = reach(r);
    if (rc != null) { g.r += rc; g.rn++; }
    g.q += enq(r);
    m.set(k, g);
  }
  return [...m.entries()].map(([k, g]) => ({ key: k, posts: g.n, avgEngagement: g.en ? g.e / g.en : 0, avgReach: g.rn ? g.r / g.rn : 0, enquiries: g.q })).sort((a, b) => b.avgEngagement - a.avgEngagement);
}

function hookStyle(hook: string | null): string {
  if (!hook) return "none";
  if (/\?/.test(hook)) return "question";
  if (/^\d|\b\d+ (ways|tips|steps|questions)\b/i.test(hook)) return "number/list";
  if (/^(parents|mummy|papa|abhibhavak)/i.test(hook)) return "direct address";
  if (/[ऀ-ॿ]/.test(hook)) return "hindi";
  return "statement";
}

const AiReview = z.object({
  summary: z.string(),
  hooks: z.array(z.string()),
  visuals: z.array(z.string()),
  ctas: z.array(z.string()),
  nextWeekFocus: z.array(z.string()),
});

/**
 * Weekly self-improvement: analyses performance, stores findings (never deleting history),
 * nudges the category mix towards what engages parents (bounded), and records best time slots.
 */
export async function weeklyReview(now = new Date()) {
  const weekStart = toIst(now).startOf("week").toISODate()!;
  const metrics = await latestPostMetrics(56);
  const enquiries = await prisma.enquiry.findMany({ where: { receivedAt: { gte: new Date(Date.now() - 56 * 86400_000) } } });
  const enqByPost = new Map<string, number>();
  for (const e of enquiries) if (e.postId) enqByPost.set(e.postId, (enqByPost.get(e.postId) ?? 0) + 1);
  const rows = metrics.filter((m) => m.post);
  const er = (r: (typeof rows)[number]) => r.engagementRate;
  const reach = (r: (typeof rows)[number]) => r.reach;
  const enq = (r: (typeof rows)[number]) => enqByPost.get(r.postId!) ?? 0;

  const categories = groupBy(rows, (r) => r.post!.category, er, reach, enq);
  const formats = groupBy(rows, (r) => r.post!.format, er, reach, enq);
  const times = groupBy(rows, (r) => (r.post!.scheduledAt ? toIst(r.post!.scheduledAt).toFormat("HH:mm") : "unknown"), er, reach, enq);
  const weekdays = groupBy(rows, (r) => (r.post!.scheduledAt ? toIst(r.post!.scheduledAt).toFormat("cccc") : "unknown"), er, reach, enq);
  const hooks = groupBy(rows, (r) => hookStyle(r.post!.hook), er, reach, enq);
  const ctas = groupBy(rows, (r) => r.post!.cta ?? "none", er, reach, enq);
  const languages = groupBy(rows, (r) => r.post!.language, er, reach, enq);
  const visuals = groupBy(rows, (r) => ((r.post!.aiMeta as { template?: string } | null)?.template ?? "unknown"), er, reach, enq);
  const reels = rows.filter((r) => r.post!.format === "REEL" && r.avgWatchTimeMs != null).sort((a, b) => (b.avgWatchTimeMs ?? 0) - (a.avgWatchTimeMs ?? 0)).slice(0, 5).map((r) => ({ title: r.post!.title, avgWatchSec: (r.avgWatchTimeMs ?? 0) / 1000, views: r.views }));
  const best = [...rows].sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0)).slice(0, 5).map((r) => ({ title: r.post!.title, platform: r.platform, er: r.engagementRate, reach: r.reach }));
  const worst = [...rows].sort((a, b) => (a.engagementRate ?? 0) - (b.engagementRate ?? 0)).slice(0, 5).map((r) => ({ title: r.post!.title, platform: r.platform, er: r.engagementRate, reach: r.reach }));

  const findings = { sample: rows.length, categories, formats, times, weekdays, hooks, ctas, languages, visuals, reels, best, worst, enquiries: enquiries.length };

  // Bounded mix adjustment: needs ≥ 8 measured posts; each category moves at most ±20% of its base, never below 3%.
  const settings = await getSettings();
  let newMix: CategoryMix | null = null;
  if (settings.autoAdjustMix && rows.length >= 8 && categories.length >= 3) {
    const overall = categories.reduce((a, c) => a + c.avgEngagement * c.posts, 0) / Math.max(1, categories.reduce((a, c) => a + c.posts, 0));
    const mix = { ...settings.categoryMix };
    for (const c of categories) {
      const k = c.key as keyof CategoryMix;
      if (!(k in mix) || c.posts < 2 || !overall) continue;
      const ratio = Math.max(0.8, Math.min(1.2, c.avgEngagement / overall + (c.enquiries > 0 ? 0.05 : 0)));
      mix[k] = Math.max(3, Math.round(mix[k] * ratio));
    }
    const total = Object.values(mix).reduce((a, b) => a + b, 0);
    for (const k of Object.keys(mix) as (keyof CategoryMix)[]) mix[k] = Math.round((mix[k] / total) * 100);
    newMix = mix;
    await updateSettings({ categoryMix: mix });
  }

  // Hashtag performance feeds back into hashtag selection.
  const tagPerf = new Map<string, { s: number; n: number }>();
  for (const r of rows) {
    const p = await prisma.contentPost.findUnique({ where: { id: r.postId! }, select: { hashtags: true } });
    for (const t of p?.hashtags ?? []) {
      const g = tagPerf.get(t.replace("#", "")) ?? { s: 0, n: 0 };
      g.s += r.engagementRate ?? 0;
      g.n++;
      tagPerf.set(t.replace("#", ""), g);
    }
  }
  for (const [tag, g] of tagPerf) await prisma.hashtag.updateMany({ where: { tag }, data: { avgEngagement: g.s / g.n } });

  let text = `Measured ${rows.length} posts. Best category: ${categories[0]?.key ?? "n/a"}; best time: ${times[0]?.key ?? "n/a"}; best hook style: ${hooks[0]?.key ?? "n/a"}; best CTA: ${ctas[0]?.key ?? "n/a"}.`;
  let aiNotes: z.infer<typeof AiReview> | null = null;
  if (rows.length >= 3) {
    try {
      const r = await ai.text({
        purpose: "weekly_review", schema: AiReview, effort: "medium", maxTokens: 4000,
        system: "You are a data-driven social media strategist for a CBSE school in Gaya. Optimise for parent trust, enquiries and school visits — not vanity likes. Be specific and brief.",
        prompt: `Performance data for the last 8 weeks (engagement rate = interactions/reach):\n${JSON.stringify(findings).slice(0, 30000)}\n\nWhich hooks, visual styles, categories, times and CTAs work best for parents? What should next week focus on?`,
      });
      aiNotes = r.json ?? null;
      if (aiNotes) text = `${aiNotes.summary}\nHooks: ${aiNotes.hooks.join("; ")}\nVisuals: ${aiNotes.visuals.join("; ")}\nCTAs: ${aiNotes.ctas.join("; ")}\nFocus: ${aiNotes.nextWeekFocus.join("; ")}`;
    } catch {
      /* rule-based summary stands */
    }
  }

  const weekDate = new Date(weekStart);
  await prisma.strategyInsight.upsert({
    where: { organizationId_weekStart_kind: { organizationId: currentOrgId(), weekStart: weekDate, kind: "summary" } },
    create: { weekStart: weekDate, kind: "summary", findings: { text, ...findings } as object, recommendations: { newMix, ai: aiNotes } as object, applied: !!newMix },
    update: { findings: { text, ...findings } as object, recommendations: { newMix, ai: aiNotes } as object, applied: !!newMix },
  });
  await notify({ event: "weekly_report", title: `Weekly performance report (week of ${weekStart})`, body: text + (newMix ? `\n\nContent mix updated: ${Object.entries(newMix).map(([k, v]) => `${k} ${v}%`).join(", ")}` : ""), dedupeKey: `weekly:${weekStart}` });
  return { weekStart, findings, newMix, text };
}

/** Daily summary for the administrator. */
export async function dailySummary(now = new Date()) {
  const start = toIst(now).startOf("day").toJSDate();
  const end = toIst(now).endOf("day").toJSDate();
  const [published, failed, upcoming, pending] = await Promise.all([
    prisma.publishingJob.count({ where: { status: "SUCCEEDED", publishedAt: { gte: start, lte: end } } }),
    prisma.publishingJob.count({ where: { status: { in: ["FAILED", "MISSED"] }, updatedAt: { gte: start, lte: end } } }),
    prisma.publishingJob.count({ where: { status: { in: ["SCHEDULED", "RETRY_WAIT"] }, runAt: { gt: end, lte: new Date(end.getTime() + 86400_000) } } }),
    prisma.contentPost.count({ where: { status: "PENDING_APPROVAL" } }),
  ]);
  const body = `Today: ${published} published, ${failed} failed/missed.\nTomorrow: ${upcoming} scheduled.\nAwaiting your approval: ${pending}.`;
  await notify({ event: "daily_summary", title: `Daily publishing summary — ${istNow().toFormat("dd LLL yyyy")}`, body, dedupeKey: `daily:${toIst(now).toISODate()}` });
  return { published, failed, upcoming, pending };
}

/** Enquiry trend report (weekly). */
export async function enquiryTrends(now = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * 86400_000), twoWeeks = new Date(now.getTime() - 14 * 86400_000);
  const [thisWeek, lastWeek, bySource, visits, converted] = await Promise.all([
    prisma.enquiry.count({ where: { receivedAt: { gte: weekAgo } } }),
    prisma.enquiry.count({ where: { receivedAt: { gte: twoWeeks, lt: weekAgo } } }),
    prisma.enquiry.groupBy({ by: ["source"], where: { receivedAt: { gte: weekAgo } }, _count: true }),
    prisma.enquiry.count({ where: { receivedAt: { gte: weekAgo }, visitBooked: true } }),
    prisma.enquiry.count({ where: { convertedAt: { gte: weekAgo } } }),
  ]);
  const body = `Enquiries this week: ${thisWeek} (last week ${lastWeek}). Visits booked: ${visits}. Admissions converted: ${converted}.\nBy source: ${bySource.map((s) => `${s.source} ${s._count}`).join(", ") || "none"}`;
  await notify({ event: "enquiry_trends", title: "Admission enquiry trends", body, dedupeKey: `enq:${toIst(now).toISODate()}` });
  return { thisWeek, lastWeek, visits, converted };
}
