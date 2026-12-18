import { prisma, prismaBase } from "../lib/db.js";
import { withOrg } from "../lib/tenant.js";
import { logger } from "../lib/logger.js";
import { getSettings } from "../lib/settings.js";
import { planAhead, monthlyStrategy } from "../content/planner.js";
import { ingestAccountInsights, ingestPostInsights, monthlyRollup } from "../analytics/ingest.js";
import { dailySummary, enquiryTrends, weeklyReview } from "../analytics/review.js";
import { fillMissingHandles, refreshCompetitors } from "../research/competitors.js";
import { buildDesignBrief, researchCompetitorMedia } from "../research/media.js";
import { checkTokenHealth } from "../meta/oauth.js";
import { enqueueGenerate } from "./queues.js";
import { draftsDueForGeneration, sweepApprovals } from "../content/approvalDay.js";
import { expiryReminders, liveOrgWhere, proExpiryReminders } from "../lib/orgExpiry.js";
import { pollFal, runProStep } from "../pro/pipeline.js";
import { planProPosts, startDueProPosts } from "../pro/autoPlan.js";

/** Default automation rules (cron in Asia/Kolkata). Admin can enable/disable and change schedules. */
export const DEFAULT_RULES = [
  { key: "plan_calendar", name: "Plan content calendar", cron: "30 0 * * *", description: "Creates calendar slots and draft posts for the planning horizon from posting rules, festivals and campaigns." },
  { key: "generate_ahead", name: "Generate content ahead of time", cron: "*/15 * * * *", description: "Writes all of a day's posts together once that day's first post is within the generate-ahead window and sends them for approval as one bundle. Reminds 2 hours before each post and skips posts not approved in time." },
  { key: "token_check", name: "Meta token & permission check", cron: "0 6 * * *", description: "Validates Facebook/Instagram tokens, refreshes long-lived tokens and alerts before expiry." },
  { key: "analytics_ingest", name: "Analytics ingestion", cron: "15 */6 * * *", description: "Pulls post and account insights and stores daily snapshots." },
  { key: "monthly_rollup", name: "Monthly analytics snapshot", cron: "0 2 1 * *", description: "Stores monthly snapshots from daily data (history is never deleted)." },
  { key: "weekly_review", name: "Weekly performance review", cron: "0 6 * * 1", description: "Analyses hooks, visuals, categories, times, CTAs and Reels retention, and adjusts the strategy." },
  { key: "daily_summary", name: "Daily publishing summary", cron: "0 21 * * *", description: "Emails the daily publishing summary." },
  { key: "competitor_refresh", name: "Competitor research refresh", cron: "0 3 * * 0", description: "Refreshes public competitor data, detects messaging changes and admission campaigns." },
  { key: "enquiry_trends", name: "Enquiry trends report", cron: "0 9 * * 1", description: "Weekly admission enquiry trend report." },
  { key: "monthly_strategy", name: "Monthly content strategy", cron: "0 10 25 * *", description: "Builds next month's content strategy and sends it to the administrator." },
  { key: "org_expiry", name: "Subscription expiry reminders", cron: "0 9 * * *", description: "Reminds organizations and the platform owner 30 and 15 days before an organization's paid period (and its Pro subscription) ends, and when it ends." },
  { key: "pro_poll", name: "Pro Studio: check fal.ai renders", cron: "* * * * *", description: "Every minute, collects finished fal.ai pictures and videos whose webhook did not arrive, and retries failed submissions." },
  { key: "cleanup", name: "Housekeeping", cron: "0 4 * * *", description: "Removes expired sessions and OAuth states." },
] as const;

export async function ensureAutomationRules() {
  for (const r of DEFAULT_RULES) {
    await prisma.automationRule.upsert({ where: { key: r.key }, create: { ...r }, update: { name: r.name, description: r.description } });
  }
}

/** Generate posts whose slot is within the generate-ahead window (and retry failed ones up to 3 times). */
export async function generateAhead(): Promise<number> {
  const s = await getSettings();
  await sweepApprovals();
  const posts = await draftsDueForGeneration(s.generateAheadHours);
  for (const p of posts) {
    await prisma.contentPost.update({ where: { id: p.id }, data: { status: "GENERATING" } });
    await enqueueGenerate(p.id);
  }
  return posts.length;
}

export const TASKS: Record<string, (data?: Record<string, unknown>) => Promise<unknown>> = {
  plan_calendar: async () => ({ ...(await planAhead()), pro: await planProPosts() }),
  generate_ahead: async () => ({ posts: await generateAhead(), pro: await startDueProPosts() }),
  token_check: () => checkTokenHealth(),
  analytics_ingest: async () => ({ posts: await ingestPostInsights(), accounts: await ingestAccountInsights() }),
  monthly_rollup: (d) => monthlyRollup(d?.month as string | undefined),
  weekly_review: () => weeklyReview(),
  daily_summary: () => dailySummary(),
  competitor_refresh: () => refreshCompetitors({ useAi: true }),
  /** One competitor, started from the dashboard (Add competitor, or "Read their posts"). */
  competitor_media: async (d) => {
    const c = await prisma.competitor.findUnique({ where: { id: String(d?.competitorId) } });
    if (!c) return null;
    const r = await researchCompetitorMedia(await fillMissingHandles(c));
    await prisma.competitorObservation.create({ data: { competitorId: c.id, kind: "note", summary: `Posts read: ${r.posts}, analysed for design: ${r.analysed}${r.notes.length ? `. ${r.notes.join(". ")}` : ""}` } });
    await buildDesignBrief().catch(() => null);
    return r;
  },
  enquiry_trends: () => enquiryTrends(),
  monthly_strategy: (d) => monthlyStrategy(d?.month as string | undefined),
  org_expiry: async () => ({ ...(await expiryReminders()), pro: await proExpiryReminders() }),
  /** One Pro Studio job, started from the dashboard; runs the job's current stage. */
  pro_step: (d) => runProStep(String(d?.jobId)),
  pro_poll: () => pollFal(),
  cleanup: async () => {
    const s = await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    const o = await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    return { sessions: s.count, states: o.count };
  },
};

/** Platform-wide tasks run once; every other task runs once per active organization (or just the one that asked). */
const GLOBAL_TASKS = new Set(["cleanup", "org_expiry", "pro_poll"]);

export async function runTask(key: string, data?: Record<string, unknown>) {
  if (!TASKS[key]) throw new Error(`Unknown task ${key}`);
  if (GLOBAL_TASKS.has(key)) return runTaskOnce(key, data);
  const only = typeof data?.orgId === "string" ? data.orgId : null;
  const orgs = await prismaBase.organization.findMany({ where: { ...liveOrgWhere(), ...(only ? { id: only } : {}) }, select: { id: true, slug: true }, orderBy: { createdAt: "asc" } });
  const results: Record<string, unknown> = {};
  let firstError: unknown = null;
  for (const o of orgs) {
    try {
      results[o.slug] = await withOrg(o.id, () => TASKS[key](data));
    } catch (err) {
      firstError ??= err;
      results[o.slug] = { error: (err as Error).message };
      logger.error({ task: key, org: o.slug, err: (err as Error).message }, "task failed for organization");
    }
  }
  const ok = !firstError;
  await prisma.automationRule.updateMany({ where: { key }, data: { lastRunAt: new Date(), lastStatus: ok ? "ok" : "error", lastMessage: JSON.stringify(results).slice(0, 500) } });
  if (firstError && orgs.length === 1) throw firstError;
  return results;
}

async function runTaskOnce(key: string, data?: Record<string, unknown>) {
  const fn = TASKS[key];
  const started = Date.now();
  try {
    const result = await fn(data);
    await prisma.automationRule.updateMany({ where: { key }, data: { lastRunAt: new Date(), lastStatus: "ok", lastMessage: JSON.stringify(result ?? {}).slice(0, 500) } });
    logger.info({ task: key, ms: Date.now() - started }, "task done");
    return result;
  } catch (err) {
    await prisma.automationRule.updateMany({ where: { key }, data: { lastRunAt: new Date(), lastStatus: "error", lastMessage: (err as Error).message.slice(0, 500) } });
    throw err;
  }
}
