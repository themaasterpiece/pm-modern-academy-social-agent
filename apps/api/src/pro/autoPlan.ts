import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import { getSettings } from "../lib/settings.js";
import { inPostingHours, istMonthKey, istToUtc, toIst } from "../lib/time.js";
import { currentOrgId } from "../lib/tenant.js";
import { logger } from "../lib/logger.js";
import { notify } from "../notify/index.js";
import { audit } from "../lib/audit.js";
import { enqueueSystem } from "../jobs/queues.js";
import { draftsDueForGeneration } from "../content/approvalDay.js";
import { getDesignBrief, briefForPrompt } from "../research/media.js";
import { estimateCost, FORMAT_INFO, getProSettings, proStatus, type ProFormat, type ProSettings } from "./config.js";
import { falKey } from "./fal.js";
import { brandBlock, buildProductionSpec } from "./promptArchitect.js";

/**
 * Automatic Pro posts (Ravi, 19 Dec): a few premium posts a month (default 6), every 3–4 days, within a monthly
 * budget. They are placed in the Content Calendar, made when their day comes up for generation (with that day's
 * other posts), then follow the normal rules: approval mode → Approval Queue; autonomous → approved and published.
 */

export const PRO_TO_POST_FORMAT: Record<ProFormat, "REEL" | "CAROUSEL" | "IMAGE"> = {
  avatar_reel: "REEL", animated_reel: "REEL", cinematic_reel: "REEL", photo_carousel_reel: "REEL", carousel: "CAROUSEL", photo_post: "IMAGE",
};

const AUTO = "auto";
/** An unapproved plan item is skipped once less than this is left before its time (making a Reel can take ~1 hour). */
const PROPOSED_GRACE_MS = 3 * 3600_000; // ProJob.createdBy marker for automatically planned jobs
const LIVE_POST = { notIn: ["CANCELLED", "REJECTED"] as ("CANCELLED" | "REJECTED")[] };

function usableFormats(pro: ProSettings): ProFormat[] {
  const list = pro.autoPlan.formats.filter((f) => f !== "avatar_reel" || (pro.presenterMediaId && pro.presenterConsent));
  return list.length ? list : ["carousel"];
}

const EVERGREEN = [
  "How our smart classrooms make science easy to understand",
  "A morning at school: assembly, prayer and a joyful start to learning",
  "Five reading habits parents can build at home",
  "Why activity-based learning helps young children remember more",
  "Our library: building a love for books",
  "Sports and fitness: why every child should play every day",
  "Art and craft: letting creativity grow",
  "Good manners and values we teach every day",
  "How to prepare your child for exams without stress",
  "Healthy tiffin ideas for school children",
  "Safe school transport: what parents should check",
  "The role of parents in a child's learning",
];

/** Topic ideas for the next automatic Pro posts, from the Brand Kit, approved facts and the competitor design brief. */
async function ideasFor(formats: ProFormat[], recent: string[]): Promise<string[]> {
  const { text: brand } = await brandBlock();
  const design = briefForPrompt(await getDesignBrief().catch(() => null));
  const month = toIst(new Date()).toFormat("LLLL yyyy");
  const r = await ai.text({
    purpose: "pro_ideas", maxTokens: 1500,
    schema: z.object({ ideas: z.array(z.string().min(10).max(200)) }),
    system: "You plan premium social media posts for an Indian CBSE school's Facebook Page and Instagram. Each idea is one sentence a creative team can turn into the given format. Topics: learning, values, activities, parenting tips, facilities (only if in the approved facts), seasonal moments in Bihar. Never invent results, fees, dates, ranks or admissions details; never mention other schools.",
    prompt: `Month: ${month}. Formats, in order: ${formats.map((f) => `${f} (${FORMAT_INFO[f].label})`).join("; ")}.
Recent ideas (don't repeat): ${recent.join(" | ") || "none"}.
${brand}
${design}
Return JSON {"ideas": [one idea per format, same order]}.`,
    templateFallback: () => ({ ideas: formats.map((_, i) => EVERGREEN.filter((e) => !recent.includes(e))[i % EVERGREEN.length] ?? EVERGREEN[i % EVERGREEN.length]) }),
  });
  const ideas = r.json!.ideas;
  return formats.map((_, i) => ideas[i] ?? EVERGREEN[i % EVERGREEN.length]);
}

/** Free calendar time: the planned time, moved on by 15 minutes while another post already uses it. */
async function freeSlot(at: Date, format: "REEL" | "CAROUSEL" | "IMAGE"): Promise<Date> {
  let t = at;
  for (let i = 0; i < 8; i++) {
    const clash = await prisma.calendarSlot.findFirst({ where: { slotAt: t, format } });
    const post = await prisma.contentPost.findFirst({ where: { scheduledAt: t, status: LIVE_POST } });
    if (!clash && !post) return t;
    t = new Date(t.getTime() + 15 * 60_000);
  }
  return t;
}

/**
 * Monthly Pro plan (Ravi, 19 Dec): generation costs money, so each month's Pro posts are first proposed as a plan
 * with the full expected output (dates, format, idea, hook, scenes, captions, estimated cost). Nothing is paid for
 * until the plan is approved; approved items are then made on their day and posted automatically.
 * Plans the current month (when it has no plan yet) and, from the 25th, the next month.
 */
export async function planProPosts(from = new Date()): Promise<{ planned: number; skipped?: string }> {
  const pro = await getProSettings();
  const plan = await proStatus();
  if (!pro.autoPlan.enabled) return { planned: 0, skipped: "automatic Pro posts are off" };
  if (!plan.active) return { planned: 0, skipped: "Pro is not active" };
  const today = toIst(from);
  let planned = (await planProMonth(today.toFormat("yyyy-MM"), from)).planned;
  if (today.day >= 25) planned += (await planProMonth(today.plus({ months: 1 }).toFormat("yyyy-MM"), from)).planned;
  return { planned };
}

/** Proposes one month's Pro posts (idempotent: a month that already has a plan is left alone). */
export async function planProMonth(month: string, from = new Date()): Promise<{ planned: number; usd: number }> {
  const pro = await getProSettings();
  const ap = pro.autoPlan;
  const plan = await proStatus();
  const settings = await getSettings();
  const monthStart = toIst(new Date(`${month}-01T12:00:00+05:30`)).startOf("month");
  const org = await prisma.organization.findUnique({ where: { id: currentOrgId() }, select: { expiresAt: true } });
  let end = monthStart.endOf("month").toJSDate();
  if (plan.proUntil && plan.proUntil < end) end = plan.proUntil;
  if (org?.expiresAt && org.expiresAt < end) end = org.expiresAt;

  const autoJobs = await prisma.proJob.findMany({ where: { createdBy: AUTO, status: { notIn: ["cancelled"] } }, orderBy: { createdAt: "asc" } });
  const posts = autoJobs.length ? await prisma.contentPost.findMany({ where: { proJobId: { in: autoJobs.map((j) => j.id) }, scheduledAt: { not: null } }, orderBy: { scheduledAt: "asc" } }) : [];
  if (posts.some((p) => istMonthKey(p.scheduledAt!) === month && p.status !== "CANCELLED")) return { planned: 0, usd: 0 };
  const formats = usableFormats(pro);
  const n = autoJobs.length;
  const earliest = toIst(from).startOf("day").plus({ days: 1 });
  const last = posts.filter((p) => p.scheduledAt! < monthStart.toJSDate()).pop()?.scheduledAt;
  let day = last ? toIst(last).startOf("day").plus({ days: ap.gapDays[n % ap.gapDays.length] ?? 3 }) : monthStart;
  if (day < monthStart) day = monthStart;
  if (day < earliest) day = earliest;

  const wanted: { at: Date; format: ProFormat; est: number }[] = [];
  let usd = 0;
  for (let guard = 0; guard < 40 && wanted.length < ap.postsPerMonth; guard++) {
    const at = istToUtc(day.toISODate()!, ap.time);
    if (at > end) break;
    if (inPostingHours(at, settings.postingHours)) {
      // Rotate the formats; when one would go over the month's budget, try the cheaper ones.
      const k = (n + wanted.length) % formats.length;
      const order = [...formats.slice(k), ...formats.slice(0, k)];
      const fit = order.map((f) => ({ f, est: estimateCost(f, pro.prices, { models: pro.models }) })).find((x) => usd + x.est <= ap.monthlyBudgetUsd);
      if (!fit) break; // the month's budget is used up
      wanted.push({ at, format: fit.f, est: fit.est });
      usd += fit.est;
    }
    day = day.plus({ days: ap.gapDays[(n + wanted.length) % ap.gapDays.length] ?? 3 });
  }
  if (!wanted.length) return { planned: 0, usd: 0 };

  const ideas = await ideasFor(wanted.map((w) => w.format), autoJobs.slice(-12).map((j) => j.idea));
  const label = monthStart.toFormat("LLLL yyyy");
  for (const [i, w] of wanted.entries()) {
    const format = PRO_TO_POST_FORMAT[w.format];
    const at = await freeSlot(w.at, format);
    // The expected output: the full production spec (scenes, hook, captions, hashtags) written now with text AI
    // only, so it can be approved before any paid picture or video is made.
    const spec = await buildProductionSpec({ idea: ideas[i], format: w.format, language: "en", channels: ap.channels });
    const seconds = spec.scenes.reduce((a, x) => a + x.duration_sec, 0);
    const est = estimateCost(w.format, pro.prices, { scenes: spec.scenes.length, slides: spec.scenes.length, seconds, models: pro.models });
    const cal = await prisma.contentCalendar.upsert({ where: { organizationId_month: { organizationId: currentOrgId(), month: istMonthKey(at) } }, create: { month: istMonthKey(at) }, update: {} });
    const job = await prisma.proJob.create({ data: { format: w.format, idea: ideas[i], channels: ap.channels, language: "en", stage: "prompt", status: "proposed", createdBy: AUTO, estimateUsd: est, spec: spec as object } });
    const post = await prisma.contentPost.create({
      data: {
        title: `★ Pro ${FORMAT_INFO[w.format].label}: ${spec.title || ideas[i]}`.slice(0, 200), category: "BRAND", format, platforms: ap.channels, status: "DRAFT", scheduledAt: at,
        language: "en", createdBy: "ai", brief: ideas[i], proJobId: job.id, aiMeta: { pro: true, auto: true, format: w.format, estimateUsd: est, planMonth: month },
      },
    });
    await prisma.proJob.update({ where: { id: job.id }, data: { postId: post.id } });
    await prisma.calendarSlot.create({ data: { calendarId: cal.id, slotAt: at, category: "BRAND", format, platforms: ap.channels, theme: `Pro: ${FORMAT_INFO[w.format].label}`, postId: post.id } });
  }
  const total = Math.round((await monthPlan(month)).usd * 100) / 100;
  await audit({ actor: "ai", action: "pro.plan_proposed", entityType: "pro_plan", entityId: month, details: { posts: wanted.length, usd: total } });
  await notify({
    event: "approval_needed", severity: "info", title: `Approve the Pro plan for ${label}: ${wanted.length} posts, about $${total.toFixed(2)}`,
    body: `Dates, formats, ideas, scenes and captions are ready to check. Nothing is generated or paid for until you approve the plan.${(await falKey()) ? "" : " Also add your fal.ai key (Pro Studio → Pro providers & costs)."}`,
    data: { url: `/pro/plan?month=${month}` }, dedupeKey: `proplan:${month}`,
  });
  return { planned: wanted.length, usd: total };
}

/** One month's automatic Pro posts with their expected output. */
export async function monthPlan(month: string) {
  const start = toIst(new Date(`${month}-01T12:00:00+05:30`)).startOf("month");
  const posts = await prisma.contentPost.findMany({
    where: { proJobId: { not: null }, scheduledAt: { gte: start.toJSDate(), lte: start.endOf("month").toJSDate() } },
    orderBy: { scheduledAt: "asc" }, select: { id: true, scheduledAt: true, status: true, proJobId: true, title: true },
  });
  const jobs = await prisma.proJob.findMany({ where: { id: { in: posts.map((p) => p.proJobId!) }, createdBy: AUTO } });
  const items = posts.map((p) => ({ post: p, job: jobs.find((j) => j.id === p.proJobId) })).filter((x) => x.job);
  const live = items.filter((x) => x.post.status !== "CANCELLED");
  return {
    month, items,
    usd: live.reduce((a, x) => a + Math.max(x.job!.estimateUsd, x.job!.costUsd), 0),
    proposed: live.filter((x) => x.job!.status === "proposed").length,
    approved: live.filter((x) => x.job!.status !== "proposed").length,
  };
}

/** Approves a month's plan (or some of its items): they will be generated on their day and posted automatically. */
export async function approvePlan(month: string, jobIds: string[] | null, userId?: string) {
  const plan = await monthPlan(month);
  const ids = plan.items.filter((x) => x.job!.status === "proposed" && x.post.status !== "CANCELLED" && (!jobIds || jobIds.includes(x.job!.id))).map((x) => x.job!.id);
  await prisma.proJob.updateMany({ where: { id: { in: ids } }, data: { status: "approved" } });
  await audit({ userId, actor: userId ? undefined : "ai", action: "pro.plan_approved", entityType: "pro_plan", entityId: month, details: { approved: ids.length } });
  return { approved: ids.length };
}

/** Rewrites one proposed item's expected output (optionally with a new idea). Text AI only: no paid media. */
export async function redoPlanItem(jobId: string, idea?: string) {
  const job = await prisma.proJob.findUniqueOrThrow({ where: { id: jobId } });
  if (job.status !== "proposed" && job.status !== "approved") throw new Error("Only items that are not made yet can be changed");
  const pro = await getProSettings();
  const newIdea = idea?.trim() || job.idea;
  const spec = await buildProductionSpec({ idea: newIdea, format: job.format as ProFormat, language: "en", channels: job.channels as ("FACEBOOK" | "INSTAGRAM")[] });
  const seconds = spec.scenes.reduce((a, x) => a + x.duration_sec, 0);
  const est = estimateCost(job.format as ProFormat, pro.prices, { scenes: spec.scenes.length, slides: spec.scenes.length, seconds, models: pro.models });
  await prisma.proJob.update({ where: { id: jobId }, data: { idea: newIdea, spec: spec as object, estimateUsd: est, status: "proposed" } });
  if (job.postId) await prisma.contentPost.update({ where: { id: job.postId }, data: { title: `★ Pro ${FORMAT_INFO[job.format as ProFormat].label}: ${spec.title || newIdea}`.slice(0, 200), brief: newIdea } });
  return prisma.proJob.findUniqueOrThrow({ where: { id: jobId } });
}

/** Removes one item from a plan (its calendar day is freed). */
export async function removePlanItem(jobId: string) {
  const job = await prisma.proJob.findUniqueOrThrow({ where: { id: jobId } });
  if (!["proposed", "approved"].includes(job.status)) throw new Error("This item is already being made");
  await prisma.proJob.update({ where: { id: jobId }, data: { status: "cancelled", error: "Removed from the plan" } });
  if (job.postId) {
    await prisma.calendarSlot.deleteMany({ where: { postId: job.postId } });
    await prisma.contentPost.update({ where: { id: job.postId }, data: { status: "CANCELLED" } });
  }
}

/** Cancels a planned Pro post (calendar slot freed) with a reason the team can read. */
async function skipPlanned(jobId: string, postId: string, reason: string) {
  await prisma.proJob.update({ where: { id: jobId }, data: { status: "cancelled", error: reason } });
  await prisma.contentPost.update({ where: { id: postId }, data: { status: "CANCELLED", safetyNotes: { error: reason } } });
  await notify({ event: "system", severity: "warning", title: "Pro post skipped", body: reason, data: { postId, url: "/pro/jobs" }, dedupeKey: `pro-skip:${jobId}` });
}

/** Starts the planned Pro posts whose day is now due for generation (same window as the day's other posts). */
export async function startDueProPosts(): Promise<{ started: number; skipped: number }> {
  const settings = await getSettings();
  const due = await draftsDueForGeneration(settings.generateAheadHours, 10, { pro: true });
  let started = 0, skipped = 0;
  for (const post of due) {
    const job = post.proJobId ? await prisma.proJob.findUnique({ where: { id: post.proJobId } }) : null;
    if (!job || !["proposed", "approved"].includes(job.status)) continue;
    try {
      if (job.status === "proposed") {
        // Still time to approve: wait. Only when too little time is left to make it is the item skipped (never paid for).
        if (post.scheduledAt && post.scheduledAt.getTime() - Date.now() > PROPOSED_GRACE_MS) continue;
        await skipPlanned(job.id, post.id, `"${job.idea}" was skipped: its monthly Pro plan was not approved in time.`); skipped++; continue;
      }
      const plan = await proStatus();
      if (!plan.active) { await skipPlanned(job.id, post.id, "Pro is not active for this organization any more, so this Pro post was skipped."); skipped++; continue; }
      const key = await falKey();
      if (!key) { await skipPlanned(job.id, post.id, `"${job.idea}" was skipped: no fal.ai key. Add it in Pro Studio → Pro providers & costs.`); skipped++; continue; }
      const pro = await getProSettings();
      const monthStart = toIst(new Date()).startOf("month").toJSDate();
      const spent = await prisma.proJob.aggregate({ where: { createdBy: AUTO, updatedAt: { gte: monthStart }, status: { in: ["running", "ready"] } }, _sum: { costUsd: true } });
      if ((spent._sum.costUsd ?? 0) + job.estimateUsd > pro.autoPlan.monthlyBudgetUsd) {
        await skipPlanned(job.id, post.id, `"${job.idea}" was skipped: it would go over this month's Pro budget of $${pro.autoPlan.monthlyBudgetUsd}.`); skipped++; continue;
      }
      await prisma.proJob.update({ where: { id: job.id }, data: { status: "running", stage: "prompt" } });
      await prisma.contentPost.update({ where: { id: post.id }, data: { status: "GENERATING", generationAttempts: { increment: 1 } } });
      await enqueueSystem("pro_step", { jobId: job.id });
      started++;
    } catch (err) {
      logger.error({ post: post.id, err: (err as Error).message }, "could not start planned Pro post");
    }
  }
  return { started, skipped };
}

/** Removes planned (not yet started) automatic Pro posts, e.g. when automatic posts are switched off. */
export async function clearPlannedProPosts(): Promise<number> {
  const jobs = await prisma.proJob.findMany({ where: { createdBy: AUTO, status: { in: ["proposed", "approved"] } } });
  for (const j of jobs) {
    await prisma.proJob.update({ where: { id: j.id }, data: { status: "cancelled", error: "Automatic Pro posts were switched off" } });
    if (j.postId) {
      await prisma.calendarSlot.deleteMany({ where: { postId: j.postId } });
      await prisma.contentPost.update({ where: { id: j.postId }, data: { status: "CANCELLED" } }).catch(() => undefined);
    }
  }
  return jobs.length;
}
