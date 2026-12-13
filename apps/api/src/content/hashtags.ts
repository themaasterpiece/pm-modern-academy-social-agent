import { prisma } from "../lib/db.js";
import type { ContentCategory, Platform } from "../generated/prisma/enums.js";

export const DEFAULT_HASHTAGS: { tag: string; group: string; categories: ContentCategory[]; weight?: number }[] = [
  { tag: "PMModernAcademy", group: "brand", categories: [], weight: 10 },
  { tag: "ModernAcademyGaya", group: "brand", categories: [], weight: 3 },
  { tag: "CBSESchoolGaya", group: "local", categories: ["ADMISSIONS", "ACADEMIC", "BRAND", "PARENT_TRUST"], weight: 4 },
  { tag: "GayaSchools", group: "local", categories: ["ADMISSIONS", "SCHOOL_LIFE", "BRAND"], weight: 3 },
  { tag: "Gaya", group: "local", categories: ["LOCAL", "SCHOOL_LIFE"], weight: 2 },
  { tag: "GayaBihar", group: "local", categories: ["LOCAL"], weight: 2 },
  { tag: "Bihar", group: "local", categories: ["LOCAL"], weight: 1 },
  { tag: "EducationInBihar", group: "education", categories: ["ACADEMIC", "BRAND", "LOCAL"], weight: 2 },
  { tag: "CBSEEducation", group: "education", categories: ["ACADEMIC", "ADMISSIONS"], weight: 2 },
  { tag: "CBSE", group: "education", categories: ["ACADEMIC"], weight: 1 },
  { tag: "SchoolAdmissions", group: "admissions", categories: ["ADMISSIONS"], weight: 3 },
  { tag: "Admissions2027", group: "admissions", categories: ["ADMISSIONS"], weight: 2 },
  { tag: "AdmissionsOpen", group: "admissions", categories: ["ADMISSIONS"], weight: 2 },
  { tag: "NurseryAdmission", group: "admissions", categories: ["ADMISSIONS"], weight: 1 },
  { tag: "ParentingTips", group: "parenting", categories: ["PARENT_EDUCATION"], weight: 3 },
  { tag: "ParentingIndia", group: "parenting", categories: ["PARENT_EDUCATION"], weight: 2 },
  { tag: "StudyTips", group: "parenting", categories: ["PARENT_EDUCATION", "ACADEMIC"], weight: 2 },
  { tag: "ChildDevelopment", group: "parenting", categories: ["PARENT_EDUCATION"], weight: 1 },
  { tag: "ScreenTime", group: "parenting", categories: ["PARENT_EDUCATION"], weight: 1 },
  { tag: "SchoolLife", group: "education", categories: ["SCHOOL_LIFE"], weight: 2 },
  { tag: "LearningByDoing", group: "education", categories: ["ACADEMIC", "SCHOOL_LIFE"], weight: 1 },
  { tag: "ChildSafety", group: "education", categories: ["PARENT_TRUST"], weight: 1 },
  { tag: "HappyLearning", group: "education", categories: ["SCHOOL_LIFE", "PARENT_TRUST"], weight: 1 },
  { tag: "ProudMoment", group: "event", categories: ["ACHIEVEMENT"], weight: 2 },
  { tag: "StudentAchievers", group: "event", categories: ["ACHIEVEMENT"], weight: 1 },
  { tag: "TeachersOfIndia", group: "education", categories: ["BRAND"], weight: 1 },
];

/** Stable pseudo-random from string (so the same post gets the same picks on regeneration). */
function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * Picks a small, relevant, rotating set of hashtags.
 * Always includes the brand tag; adds topic/location/season tags by weight × recent performance,
 * penalising tags used in the last few posts to avoid repetition.
 */
export async function selectHashtags(o: { category: ContentCategory; platform: Platform; max: number; extra?: string[]; seed: string; occasion?: string | null }): Promise<string[]> {
  const rows = await prisma.hashtag.findMany({ where: { active: true } });
  const pool = rows.length ? rows : DEFAULT_HASHTAGS.map((h) => ({ ...h, weight: h.weight ?? 1, lastUsedAt: null, avgEngagement: null, active: true }));
  const now = Date.now();
  const scored = pool
    .filter((h) => h.group !== "brand" && (h.categories.length === 0 || h.categories.includes(o.category)))
    .map((h) => {
      const recentPenalty = h.lastUsedAt && now - h.lastUsedAt.getTime() < 2 * 86400_000 ? 0.4 : 1;
      const perf = h.avgEngagement ? 1 + Math.min(h.avgEngagement, 0.2) * 3 : 1;
      const jitter = 0.75 + (hash(o.seed + h.tag) % 1000) / 2000;
      return { tag: h.tag, score: h.weight * recentPenalty * perf * jitter };
    })
    .sort((a, b) => b.score - a.score);
  const out = ["PMModernAcademy"];
  for (const extra of o.extra ?? []) {
    const clean = extra.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (clean && !out.includes(clean)) out.push(clean);
  }
  if (o.occasion) {
    const occ = o.occasion.replace(/[^A-Za-z0-9]/g, "");
    if (occ && occ.length < 25 && !out.includes(occ)) out.push(occ);
  }
  for (const s of scored) {
    if (out.length >= o.max) break;
    if (!out.includes(s.tag)) out.push(s.tag);
  }
  return out.slice(0, o.max).map((t) => `#${t}`);
}

export async function recordHashtagUse(tags: string[]) {
  const clean = tags.map((t) => t.replace(/^#/, ""));
  await prisma.hashtag.updateMany({ where: { tag: { in: clean } }, data: { usageCount: { increment: 1 }, lastUsedAt: new Date() } });
}
