import { z } from "zod";
import { DateTime } from "luxon";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import { getSettings, type CategoryMix } from "../lib/settings.js";
import { IST, inPostingHours, istMonthKey, istToUtc, toIst } from "../lib/time.js";
import { notify } from "../notify/index.js";
import type { ContentCategory, Platform, PostFormat, PostingRule } from "../generated/prisma/client.js";
import { currentOrgId } from "../lib/tenant.js";

const CATEGORIES: ContentCategory[] = ["PARENT_EDUCATION", "ACADEMIC", "SCHOOL_LIFE", "PARENT_TRUST", "BRAND", "ADMISSIONS", "LOCAL", "ACHIEVEMENT"];

/** Effective mix for a date: base (performance-adjusted) mix with an admissions boost in season or during an approved campaign. */
export async function effectiveMix(date: Date): Promise<CategoryMix> {
  const s = await getSettings();
  const mix = { ...s.categoryMix };
  const month = toIst(date).month;
  const activeCampaign = await prisma.admissionCampaign.findFirst({ where: { approved: true, active: true, OR: [{ registrationCloses: null }, { registrationCloses: { gte: date } }] } });
  if (s.admissionSeasonMonths.includes(month) || activeCampaign) mix.ADMISSIONS = Math.round(mix.ADMISSIONS * s.admissionSeasonBoost);
  // Achievements only make sense when there are approved facts to talk about.
  const facts = await prisma.approvedFact.count({ where: { active: true, category: { in: ["achievement", "result"] } } });
  if (!facts) {
    mix.LOCAL += mix.ACHIEVEMENT;
    mix.ACHIEVEMENT = 0;
  }
  const total = Object.values(mix).reduce((a, b) => a + b, 0) || 1;
  for (const k of Object.keys(mix) as (keyof CategoryMix)[]) mix[k] = (mix[k] / total) * 100;
  return mix;
}

/** Choose the category with the largest deficit vs. target share (deterministic, avoids repeats). */
export function pickCategory(mix: CategoryMix, counts: Partial<Record<ContentCategory, number>>, lastCategory?: ContentCategory | null): ContentCategory {
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0) + 1;
  let best: ContentCategory = "PARENT_EDUCATION";
  let bestScore = -Infinity;
  for (const c of CATEGORIES) {
    const target = mix[c as keyof CategoryMix] ?? 0;
    if (target <= 0) continue;
    const actual = ((counts[c] ?? 0) / total) * 100;
    const score = target - actual - (c === lastCategory ? 15 : 0);
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return best;
}

function ruleApplies(rule: PostingRule, day: DateTime): boolean {
  if (!rule.enabled) return false;
  if (rule.daysOfWeek.length && !rule.daysOfWeek.includes(day.weekday)) return false;
  const utc = day.toUTC().toJSDate();
  if (rule.validFrom && utc < rule.validFrom) return false;
  if (rule.validUntil && utc > rule.validUntil) return false;
  return true;
}

async function calendarFor(month: string) {
  return prisma.contentCalendar.upsert({ where: { organizationId_month: { organizationId: currentOrgId(), month } }, create: { month }, update: {} });
}

/**
 * Fill calendar slots (and draft posts) for the next N days from the posting rules,
 * festival/occasion campaigns and admission campaigns. Idempotent: existing slots are kept.
 */
export async function planAhead(days?: number, from = new Date()): Promise<{ created: number }> {
  const settings = await getSettings();
  const horizon = days ?? settings.planAheadDays;
  const rules = await prisma.postingRule.findMany({ where: { enabled: true }, orderBy: { priority: "desc" } });
  const festivals = await prisma.campaign.findMany({ where: { kind: "festival", active: true, startsAt: { gte: toIst(from).startOf("day").toJSDate(), lte: toIst(from).plus({ days: horizon }).toJSDate() } } });
  const otherCampaigns = await prisma.campaign.findMany({ where: { kind: { not: "festival" }, active: true, startsAt: { lte: toIst(from).plus({ days: horizon }).toJSDate() }, endsAt: { gte: from } } });
  const admission = await prisma.admissionCampaign.findFirst({ where: { approved: true, active: true }, orderBy: { createdAt: "desc" } });
  let created = 0;

  for (let i = 0; i < horizon; i++) {
    const day = toIst(from).startOf("day").plus({ days: i });
    const dateIso = day.toISODate()!;
    const festival = festivals.find((f) => toIst(f.startsAt).toISODate() === dateIso);
    // Already greeted on an earlier run (re-planning must not add a second greeting for the same festival).
    let festivalUsed = !!festival && !!(await prisma.calendarSlot.findFirst({ where: { occasion: festival.name, slotAt: { gte: day.toUTC().toJSDate(), lt: day.plus({ days: 1 }).toUTC().toJSDate() } } }));
    const applicable = rules.filter((r) => ruleApplies(r, day));

    for (const rule of applicable) {
      const slotAt = istToUtc(dateIso, rule.timeOfDay);
      if (slotAt < new Date(Date.now() + 15 * 60_000)) continue; // too late to generate & publish
      if (!inPostingHours(slotAt, settings.postingHours)) continue; // never plan a post at an odd hour
      const formatsToday = rule.formats.length ? rule.formats : (["IMAGE"] as PostFormat[]);
      // Rotate between the allowed formats by day so e.g. IMAGE/CAROUSEL alternate.
      const format = formatsToday[(day.ordinal + rule.timeOfDay.length) % formatsToday.length];
      const existing = await prisma.calendarSlot.findFirst({ where: { slotAt, format } });
      if (existing) continue;

      const monthKey = istMonthKey(slotAt);
      const cal = await calendarFor(monthKey);
      const monthSlots = await prisma.calendarSlot.groupBy({ by: ["category"], where: { calendarId: cal.id }, _count: true });
      const counts = Object.fromEntries(monthSlots.map((s) => [s.category, s._count])) as Partial<Record<ContentCategory, number>>;
      const last = await prisma.calendarSlot.findFirst({ where: { slotAt: { lt: slotAt } }, orderBy: { slotAt: "desc" } });

      let category: ContentCategory;
      let occasion: string | null = null;
      let campaignId: string | null = null;
      let theme: string | null = null;
      let postFormat = format;
      if (festival && !festivalUsed && (format === "IMAGE" || format === "STORY")) {
        category = "LOCAL";
        occasion = festival.name;
        campaignId = festival.id;
        theme = festival.description;
        festivalUsed = true;
      } else if (rule.categories.length) {
        category = rule.categories[(day.ordinal + created) % rule.categories.length];
      } else {
        category = pickCategory(await effectiveMix(slotAt), counts, last?.category);
      }
      const camp = otherCampaigns.find((c) => c.startsAt <= slotAt && c.endsAt >= slotAt && (!c.categories.length || c.categories.includes(category)));
      if (camp && !campaignId) { campaignId = camp.id; theme = camp.description; }
      if (rule.campaignId) campaignId = rule.campaignId;
      const platforms = (rule.platforms.length ? rule.platforms : ["FACEBOOK", "INSTAGRAM"]) as Platform[];

      const post = await prisma.contentPost.create({
        data: {
          title: occasion ? `${occasion} greeting` : `${category.replace("_", " ").toLowerCase()} ${postFormat.toLowerCase()}`,
          category, format: postFormat, platforms, status: "DRAFT", scheduledAt: slotAt, occasion, campaignId,
          admissionCampaignId: category === "ADMISSIONS" && admission ? admission.id : null,
          language: "", createdBy: "ai",
        },
      });
      await prisma.calendarSlot.create({ data: { calendarId: cal.id, slotAt, ruleId: rule.id, category, format: postFormat, platforms, theme, occasion, campaignId, postId: post.id } });
      created++;
    }

    // Festival with no matching rule slot that day → add a dedicated morning slot.
    if (festival && !festivalUsed) {
      const slotAt = istToUtc(dateIso, "07:30");
      if (slotAt > new Date(Date.now() + 15 * 60_000) && !(await prisma.calendarSlot.findFirst({ where: { slotAt, format: "IMAGE" } }))) {
        const cal = await calendarFor(istMonthKey(slotAt));
        const post = await prisma.contentPost.create({ data: { title: `${festival.name} greeting`, category: "LOCAL", format: "IMAGE", platforms: ["FACEBOOK", "INSTAGRAM"], status: "DRAFT", scheduledAt: slotAt, occasion: festival.name, campaignId: festival.id, language: "", createdBy: "ai" } });
        await prisma.calendarSlot.create({ data: { calendarId: cal.id, slotAt, category: "LOCAL", format: "IMAGE", platforms: ["FACEBOOK", "INSTAGRAM"], occasion: festival.name, campaignId: festival.id, theme: festival.description, postId: post.id } });
        created++;
      }
    }
  }
  const admissions = await applyAdmissionCampaign(from, horizon);
  return { created, ...admissions };
}

const StrategySchema = z.object({
  summary: z.string(),
  weeklyThemes: z.array(z.object({ week: z.number(), theme: z.string(), why: z.string() })),
  focus: z.array(z.string()),
});

/** Monthly content strategy (AI if configured, otherwise rule-based) stored on the calendar and sent to the admin. */
export async function monthlyStrategy(month?: string) {
  const target = month ?? toIst(new Date()).plus({ months: 1 }).toFormat("yyyy-MM");
  const start = DateTime.fromISO(`${target}-01`, { zone: IST });
  const mix = await effectiveMix(start.toJSDate());
  const festivals = await prisma.campaign.findMany({ where: { kind: "festival", startsAt: { gte: start.toJSDate(), lte: start.endOf("month").toJSDate() } } });
  const insight = await prisma.strategyInsight.findFirst({ where: { kind: "summary" }, orderBy: { weekStart: "desc" } });
  const competitorNotes = await prisma.competitorObservation.findMany({ orderBy: { observedAt: "desc" }, take: 10 });
  const base = {
    summary: `Content mix for ${target}: ${Object.entries(mix).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${Math.round(v)}%`).join(", ")}. Occasions: ${festivals.map((f) => f.name).join(", ") || "none"}.`,
    weeklyThemes: [1, 2, 3, 4].map((w) => ({ week: w, theme: ["Learning habits at home", "Life at school", "Safety, care & trust", "Admissions & school visits"][w - 1], why: "Balanced rotation" })),
    focus: ["Parent trust", "School visit invitations", "Local Gaya relevance"],
  };
  const res = await ai.text({
    purpose: "monthly_strategy", schema: StrategySchema, effort: "medium", maxTokens: 4000, templateFallback: () => base,
    system: "You plan monthly social media strategy for a CBSE school in Ashok Nagar, Gaya, Bihar. Goals: awareness in Gaya, parent trust, admissions enquiries and school visits. Never invent facts about the school.",
    prompt: `Month: ${target}\nTarget category mix (%): ${JSON.stringify(mix)}\nOccasions: ${festivals.map((f) => `${f.name} (${toIst(f.startsAt).toISODate()})`).join(", ") || "none"}\nLatest performance learnings: ${(insight?.findings as { text?: string } | null)?.text ?? "none yet"}\nCompetitor observations (use only to differentiate, never name them): ${competitorNotes.map((c) => c.summary).join(" | ") || "none"}\nReturn a short summary, one theme per week and 3–5 focus points.`,
  });
  const strategy = res.json ?? base;
  await prisma.contentCalendar.upsert({ where: { organizationId_month: { organizationId: currentOrgId(), month: target } }, create: { month: target, strategy: { mix, ...strategy } as object, summary: strategy.summary }, update: { strategy: { mix, ...strategy } as object, summary: strategy.summary } });
  await notify({ event: "monthly_strategy", title: `Content strategy for ${start.toFormat("LLLL yyyy")}`, body: `${strategy.summary}\n\n${strategy.weeklyThemes.map((w) => `Week ${w.week}: ${w.theme}`).join("\n")}\n\nFocus: ${strategy.focus.join("; ")}`, dedupeKey: `strategy:${target}` });
  return strategy;
}

/**
 * Puts the approved admission campaign on the calendar: links every not-yet-generated ADMISSIONS post inside the
 * registration window to it, and when a week has fewer admissions posts than the campaign's posts-per-week, turns
 * ordinary planned posts that week into admissions posts. Drafts of a campaign that is no longer approved or
 * active are unlinked (they then use only general admissions wording). Only DRAFT posts are touched, so nothing
 * already generated, approved or published changes.
 */
export async function applyAdmissionCampaign(from = new Date(), days?: number): Promise<{ admissionsLinked: number; admissionsAdded: number }> {
  const horizon = days ?? (await getSettings()).planAheadDays;
  const until = toIst(from).plus({ days: horizon }).toJSDate();
  const camp = await prisma.admissionCampaign.findFirst({ where: { approved: true, active: true }, orderBy: { createdAt: "desc" } });
  await prisma.contentPost.updateMany({ where: { status: "DRAFT", admissionCampaignId: { not: null }, ...(camp ? { NOT: { admissionCampaignId: camp.id } } : {}) }, data: { admissionCampaignId: null } });
  if (!camp) return { admissionsLinked: 0, admissionsAdded: 0 };
  const start = new Date(Math.max(from.getTime(), camp.registrationOpens?.getTime() ?? 0));
  const end = new Date(Math.min(until.getTime(), camp.registrationCloses?.getTime() ?? until.getTime()));
  if (end <= start) return { admissionsLinked: 0, admissionsAdded: 0 };

  let added = 0;
  const target = camp.postsPerWeek ?? 0;
  if (target > 0) {
    // Week by week (Mon–Sun, IST): about postsPerWeek admissions posts, at most one a day, spread over the week.
    // A week only partly inside the planning horizon gets its share pro rata, so the first planned day of a new
    // week doesn't take the whole week's quota (Ravi saw three on one Monday).
    for (let w = toIst(start).startOf("week"); w.toJSDate() < end; w = w.plus({ weeks: 1 })) {
      const ws = new Date(Math.max(w.toJSDate().getTime(), start.getTime())), we = new Date(Math.min(w.plus({ weeks: 1 }).toJSDate().getTime(), end.getTime()));
      const coveredDays = Math.min(7, Math.max(0, (we.getTime() - ws.getTime()) / 86400_000));
      const quota = coveredDays >= 6.9 ? target : Math.round((target * coveredDays) / 7);
      const posts = await prisma.contentPost.findMany({ where: { scheduledAt: { gte: ws, lt: we }, status: { notIn: ["CANCELLED", "REJECTED"] } }, orderBy: { scheduledAt: "asc" } });
      const day = (d: Date) => toIst(d).toISODate()!;
      const use = new Map<string, number>();
      for (const p of posts) if (p.category !== "ADMISSIONS") use.set(p.category, (use.get(p.category) ?? 0) + 1);
      const swapTo = () => {
        const c = (["SCHOOL_LIFE", "ACADEMIC", "PARENT_EDUCATION", "PARENT_TRUST", "LOCAL", "BRAND"] as const).reduce((m, c) => ((use.get(c) ?? 0) < (use.get(m) ?? 0) ? c : m));
        use.set(c, (use.get(c) ?? 0) + 1);
        return c;
      };
      // 1. Trim: a second admissions draft on the same day, or more than the week's quota, goes back to the normal mix.
      const adm = posts.filter((p) => p.category === "ADMISSIONS");
      const seenDay = new Set<string>();
      let keep = 0;
      for (const p of adm) {
        const editable = p.status === "DRAFT" && !p.occasion && !p.campaignId;
        const dup = seenDay.has(day(p.scheduledAt!));
        if (editable && (dup || keep >= quota)) {
          const c = swapTo();
          await prisma.contentPost.update({ where: { id: p.id }, data: { category: c, title: `${c.toLowerCase().replace("_", " ")} ${p.format.toLowerCase()}`, admissionCampaignId: null } });
          await prisma.calendarSlot.updateMany({ where: { postId: p.id }, data: { category: c } });
          p.category = c;
          continue;
        }
        seenDay.add(day(p.scheduledAt!));
        keep++;
      }
      // 2. Top up: one per free day, days spaced evenly through the week, rotating the format.
      const need = quota - keep;
      if (need <= 0) continue;
      const byDay = new Map<string, typeof posts>();
      for (const p of posts) {
        if (p.status !== "DRAFT" || p.category === "ADMISSIONS" || p.occasion || p.campaignId || seenDay.has(day(p.scheduledAt!))) continue;
        byDay.set(day(p.scheduledAt!), [...(byDay.get(day(p.scheduledAt!)) ?? []), p]);
      }
      const days = [...byDay.keys()];
      const n = Math.min(need, days.length);
      const usedFormats: string[] = adm.filter((p) => p.category === "ADMISSIONS").map((p) => p.format);
      for (let k = 0; k < n; k++) {
        const slots = byDay.get(days[Math.floor(((k + 0.5) * days.length) / n)])!;
        const p = slots.find((x) => !usedFormats.includes(x.format)) ?? slots[k % slots.length];
        usedFormats.push(p.format);
        await prisma.contentPost.update({ where: { id: p.id }, data: { category: "ADMISSIONS", title: `admissions ${p.format.toLowerCase()}`, admissionCampaignId: camp.id } });
        await prisma.calendarSlot.updateMany({ where: { postId: p.id }, data: { category: "ADMISSIONS" } });
        added++;
      }
    }
  }
  const linked = await prisma.contentPost.updateMany({ where: { status: "DRAFT", category: "ADMISSIONS", scheduledAt: { gte: start, lte: end }, admissionCampaignId: null }, data: { admissionCampaignId: camp.id } });
  return { admissionsLinked: linked.count, admissionsAdded: added };
}
