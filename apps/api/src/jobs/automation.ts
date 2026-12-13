import { prisma } from "../lib/db.js";
import { logger } from "../lib/logger.js";
import { getSettings } from "../lib/settings.js";
import { planAhead, monthlyStrategy } from "../content/planner.js";
import { ingestAccountInsights, ingestPostInsights, monthlyRollup } from "../analytics/ingest.js";
import { dailySummary, enquiryTrends, weeklyReview } from "../analytics/review.js";
import { refreshCompetitors } from "../research/competitors.js";
import { checkTokenHealth } from "../meta/oauth.js";
import { enqueueGenerate } from "./queues.js";

/** Default automation rules (cron in Asia/Kolkata). Admin can enable/disable and change schedules. */
export const DEFAULT_RULES = [
  { key: "plan_calendar", name: "Plan content calendar", cron: "30 0 * * *", description: "Creates calendar slots and draft posts for the planning horizon from posting rules, festivals and campaigns." },
  { key: "generate_ahead", name: "Generate content ahead of time", cron: "*/15 * * * *", description: "Generates captions and creatives for posts due within the generate-ahead window, retrying failures with fallbacks." },
  { key: "token_check", name: "Meta token & permission check", cron: "0 6 * * *", description: "Validates Facebook/Instagram tokens, refreshes long-lived tokens and alerts before expiry." },
  { key: "analytics_ingest", name: "Analytics ingestion", cron: "15 */6 * * *", description: "Pulls post and account insights and stores daily snapshots." },
  { key: "monthly_rollup", name: "Monthly analytics snapshot", cron: "0 2 1 * *", description: "Stores monthly snapshots from daily data (history is never deleted)." },
  { key: "weekly_review", name: "Weekly performance review", cron: "0 6 * * 1", description: "Analyses hooks, visuals, categories, times, CTAs and Reels retention, and adjusts the strategy." },
  { key: "daily_summary", name: "Daily publishing summary", cron: "0 21 * * *", description: "Emails the daily publishing summary." },
  { key: "competitor_refresh", name: "Competitor research refresh", cron: "0 3 * * 0", description: "Refreshes public competitor data, detects messaging changes and admission campaigns." },
  { key: "enquiry_trends", name: "Enquiry trends report", cron: "0 9 * * 1", description: "Weekly admission enquiry trend report." },
  { key: "monthly_strategy", name: "Monthly content strategy", cron: "0 10 25 * *", description: "Builds next month's content strategy and sends it to the administrator." },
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
  const until = new Date(Date.now() + s.generateAheadHours * 3600_000);
  const posts = await prisma.contentPost.findMany({
    where: { scheduledAt: { lte: until, gte: new Date(Date.now() + 5 * 60_000) }, OR: [{ status: "DRAFT" }, { status: "FAILED", generationAttempts: { lt: 3 }, publishingJobs: { none: {} } }] },
    take: 10, orderBy: { scheduledAt: "asc" },
  });
  for (const p of posts) {
    await prisma.contentPost.update({ where: { id: p.id }, data: { status: "GENERATING" } });
    await enqueueGenerate(p.id);
  }
  return posts.length;
}

export const TASKS: Record<string, (data?: Record<string, unknown>) => Promise<unknown>> = {
  plan_calendar: () => planAhead(),
  generate_ahead: () => generateAhead(),
  token_check: () => checkTokenHealth(),
  analytics_ingest: async () => ({ posts: await ingestPostInsights(), accounts: await ingestAccountInsights() }),
  monthly_rollup: (d) => monthlyRollup(d?.month as string | undefined),
  weekly_review: () => weeklyReview(),
  daily_summary: () => dailySummary(),
  competitor_refresh: () => refreshCompetitors({ useAi: true }),
  enquiry_trends: () => enquiryTrends(),
  monthly_strategy: (d) => monthlyStrategy(d?.month as string | undefined),
  cleanup: async () => {
    const s = await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    const o = await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    return { sessions: s.count, states: o.count };
  },
};

export async function runTask(key: string, data?: Record<string, unknown>) {
  const fn = TASKS[key];
  if (!fn) throw new Error(`Unknown task ${key}`);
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
