import robotsParser from "robots-parser";
import { z } from "zod";
import { ai } from "../ai/router.js";
import { prisma } from "../lib/db.js";
import { sha256 } from "../lib/crypto.js";
import { logger } from "../lib/logger.js";
import { notify } from "../notify/index.js";
import { graph } from "../meta/graph.js";
import { pageToken, tokenParams } from "../meta/oauth.js";
import type { Competitor } from "../generated/prisma/client.js";
import { currentOrgId } from "../lib/tenant.js";
import { buildDesignBrief, researchCompetitorMedia } from "./media.js";
import { lookupCompetitor } from "./lookup.js";

export const USER_AGENT = "PMModernAcademySocialResearch/1.0 (+public school marketing research; respects robots.txt)";
const lastHit = new Map<string, number>();
const robotsCache = new Map<string, ReturnType<typeof robotsParser> | null>();

async function politeWait(host: string, minGapMs = 5000) {
  const last = lastHit.get(host) ?? 0;
  const wait = last + minGapMs - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastHit.set(host, Date.now());
}

/** Fetch a public page only if robots.txt allows it, with per-host rate limiting. Never bypasses logins or CAPTCHAs. */
export async function politeFetch(url: string): Promise<{ ok: boolean; status: number; text: string; reason?: string }> {
  const u = new URL(url);
  const origin = `${u.protocol}//${u.host}`;
  if (!robotsCache.has(origin)) {
    try {
      await politeWait(u.host, 1000);
      const r = await fetch(`${origin}/robots.txt`, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(15000) });
      robotsCache.set(origin, r.ok ? robotsParser(`${origin}/robots.txt`, await r.text()) : null);
    } catch {
      robotsCache.set(origin, null);
    }
  }
  const robots = robotsCache.get(origin);
  if (robots && robots.isAllowed(url, USER_AGENT) === false) return { ok: false, status: 0, text: "", reason: "Disallowed by robots.txt" };
  await politeWait(u.host);
  try {
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    if (/captcha|cf-challenge|Attention Required/i.test(text.slice(0, 5000))) return { ok: false, status: res.status, text: "", reason: "Protected by anti-bot challenge — not bypassed" };
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    return { ok: false, status: 0, text: "", reason: (err as Error).message };
  }
}

export function extractPublicText(html: string): { title: string; description: string; text: string; admissionSnippets: string[] } {
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? "";
  const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i)?.[1] ?? "";
  const text = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  const admissionSnippets = [...text.matchAll(/[^.]{0,120}\badmission[^.]{0,160}\./gi)].map((m) => m[0].trim()).slice(0, 5);
  return { title, description, text: text.slice(0, 20000), admissionSnippets };
}

/** Official Instagram Business Discovery — public metrics of other professional accounts via our own connected account. */
export async function instagramDiscovery(username: string) {
  const ig = await prisma.socialAccount.findFirst({ where: { platform: "INSTAGRAM", active: true } });
  if (!ig) return null;
  const token = await pageToken(ig.id);
  const fields = `business_discovery.username(${username}){username,name,followers_count,media_count,media.limit(15){caption,like_count,comments_count,timestamp,media_type}}`;
  const r = await graph.get<{ business_discovery?: { followers_count?: number; media_count?: number; media?: { data: { caption?: string; like_count?: number; comments_count?: number; timestamp: string; media_type: string }[] } } }>(ig.externalId, { fields, ...tokenParams(token) });
  const bd = r.business_discovery;
  if (!bd) return null;
  const media = bd.media?.data ?? [];
  const times = media.map((m) => new Date(m.timestamp).getTime()).sort((a, b) => b - a);
  const spanWeeks = times.length > 1 ? (times[0] - times[times.length - 1]) / (7 * 86400_000) : 0;
  const perWeek = spanWeeks > 0 ? media.length / spanWeeks : null;
  const avgLikes = media.length ? media.reduce((a, m) => a + (m.like_count ?? 0), 0) / media.length : null;
  const avgComments = media.length ? media.reduce((a, m) => a + (m.comments_count ?? 0), 0) / media.length : null;
  const types = media.reduce<Record<string, number>>((a, m) => ((a[m.media_type] = (a[m.media_type] ?? 0) + 1), a), {});
  const admissionPosts = media.filter((m) => /admission|enrol|registration|प्रवेश|नामांकन/i.test(m.caption ?? "")).length;
  return { followers: bd.followers_count, mediaCount: bd.media_count, postsPerWeek: perWeek, avgLikes, avgComments, mediaTypes: types, admissionPosts, captions: media.map((m) => (m.caption ?? "").slice(0, 200)) };
}

const ResearchSchema = z.object({
  schools: z.array(z.object({
    name: z.string(), locality: z.string(), approxDistanceKm: z.number(), website: z.string(), facebookUrl: z.string(), instagramUrl: z.string(),
    cbseAffiliation: z.string(), classesOffered: z.string(), facilities: z.array(z.string()), usps: z.array(z.string()),
    admissionCampaigns: z.string(), contentThemes: z.array(z.string()), brandingStyle: z.string(), strengths: z.array(z.string()),
    weaknesses: z.array(z.string()), opportunities: z.array(z.string()), sources: z.array(z.string()), unavailable: z.array(z.string()),
  })),
});

/**
 * AI-assisted public web research (Claude with web search). Only public sources; every school must carry sources;
 * fields without reliable information must be listed in `unavailable` rather than guessed.
 */
export async function discoverCompetitors(): Promise<number> {
  const school = await prisma.schoolProfile.findFirst();
  const known = await prisma.competitor.findMany({ select: { name: true } });
  const res = await ai.text({
    purpose: "competitor_research", webSearch: true, cacheTtlHours: 24, schema: ResearchSchema, effort: "high", maxTokens: 32000,
    system: "You are a careful market researcher. Use only publicly available sources (official websites, CBSE SARAS affiliation listings, Google Maps listings, public social pages, public news). Never guess: if a field is not verifiable, use an empty value and add the field name to `unavailable`. Every school must list the source URLs you used. Do not copy copyrighted text — summarise.",
    prompt: `Identify up to 20 CBSE-affiliated schools that compete with ${school?.name ?? "PM Modern Academy"} (${school?.locality ?? "Ashok Nagar"}, Gaya, Bihar ${school?.pinCode ?? "823001"}) for parents within a practical commuting radius of Gaya city. Already known: ${known.map((k) => k.name).join(", ") || "none"} — include them too with refreshed data. For each, give the fields in the schema. approxDistanceKm: approximate road distance from Ashok Nagar, Gaya (0 if unknown and add to unavailable). Return JSON only.`,
  });
  const schools = res.json?.schools ?? [];
  let n = 0;
  for (const s of schools) {
    if (!s.name || !s.sources.length) continue;
    const data = {
      locality: s.locality || null, distanceKm: s.approxDistanceKm || null, website: s.website || null, facebookUrl: s.facebookUrl || null, instagramUrl: s.instagramUrl || null,
      instagramUsername: s.instagramUrl?.match(/instagram\.com\/([^/?#]+)/)?.[1] ?? null,
      cbseAffiliation: s.cbseAffiliation || null, classesOffered: s.classesOffered || null, facilities: s.facilities, usps: s.usps,
      admissionCampaigns: s.admissionCampaigns || null, contentThemes: s.contentThemes, brandingStyle: s.brandingStyle || null,
      strengths: s.strengths, weaknesses: s.weaknesses, opportunities: s.opportunities, unavailable: s.unavailable,
      sources: s.sources.map((url) => ({ url, accessedAt: new Date().toISOString() })), dataQuality: s.unavailable.length > 6 ? "unverified" : "partial", lastResearchedAt: new Date(),
    };
    await prisma.competitor.upsert({ where: { organizationId_name: { organizationId: currentOrgId(), name: s.name } }, create: { name: s.name, ...data }, update: data });
    n++;
  }
  return n;
}

/** Weekly refresh: website change detection (robots-aware), Instagram public metrics, campaign detection, report. */
export async function refreshCompetitors(opts: { useAi?: boolean } = {}): Promise<{ checked: number; changes: string[] }> {
  if (opts.useAi) {
    try {
      await discoverCompetitors();
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "AI competitor discovery unavailable");
    }
  }
  const competitors = await prisma.competitor.findMany({ where: { active: true } });
  const changes: string[] = [];
  for (const c of competitors) {
    try {
      changes.push(...(await refreshOne(c)));
    } catch (err) {
      logger.warn({ competitor: c.name, err: (err as Error).message }, "competitor refresh failed");
    }
    try {
      const filled = await fillMissingHandles(c);
      const r = await researchCompetitorMedia(filled);
      if (r.analysed) changes.push(`${c.name}: ${r.analysed} new posts analysed for design`);
    } catch (err) {
      logger.warn({ competitor: c.name, err: (err as Error).message }, "competitor media research failed");
    }
  }
  try {
    await buildDesignBrief();
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "design brief failed");
  }
  const body = changes.length ? `Changes detected this week:\n- ${changes.join("\n- ")}` : `No major changes detected across ${competitors.length} tracked schools.`;
  await notify({ event: "competitor_report", title: "Weekly competitor intelligence report", body, dedupeKey: `competitors:${new Date().toISOString().slice(0, 10)}` });
  return { checked: competitors.length, changes };
}

/** Finds a competitor's Instagram and Facebook from its website/CBSE record when they are missing (once a week at most). */
export async function fillMissingHandles(c: Competitor): Promise<Competitor> {
  if (c.instagramUsername && c.facebookUrl) return c;
  const r = await lookupCompetitor({ name: c.name, website: c.website ?? undefined, affiliation: c.cbseAffiliation ?? undefined, instagramUsername: c.instagramUsername ?? undefined, facebookUrl: c.facebookUrl ?? undefined });
  const data: Partial<Competitor> = {};
  if (!c.instagramUsername && r.instagramUsername) Object.assign(data, { instagramUsername: r.instagramUsername, instagramUrl: r.instagramUrl, followers: r.followers ?? c.followers });
  if (!c.facebookUrl && r.facebookUrl) data.facebookUrl = r.facebookUrl;
  if (!Object.keys(data).length) return c;
  const sources = [...(((c.sources as { url: string }[] | null) ?? [])), ...r.sources.map((s) => ({ url: s.url, title: s.what, accessedAt: new Date().toISOString() }))];
  return prisma.competitor.update({ where: { id: c.id }, data: { ...data, sources } });
}

async function refreshOne(c: Competitor): Promise<string[]> {
  const changes: string[] = [];
  if (c.website) {
    const page = await politeFetch(c.website);
    if (page.ok) {
      const ex = extractPublicText(page.text);
      const fp = sha256(`${ex.title}|${ex.description}|${ex.admissionSnippets.join("|")}`);
      const last = await prisma.competitorObservation.findFirst({ where: { competitorId: c.id, kind: { in: ["snapshot", "messaging_change"] } }, orderBy: { observedAt: "desc" } });
      if (!last || last.fingerprint !== fp) {
        const kind = last ? "messaging_change" : "snapshot";
        const summary = last ? `Website messaging changed: "${ex.title}" — ${ex.description.slice(0, 160)}` : `Website baseline captured: "${ex.title}"`;
        await prisma.competitorObservation.create({ data: { competitorId: c.id, kind, summary, sourceUrl: c.website, fingerprint: fp, data: { title: ex.title, description: ex.description, admissionSnippets: ex.admissionSnippets } } });
        if (last) changes.push(`${c.name}: ${summary}`);
        if (ex.admissionSnippets.length) {
          await prisma.competitorObservation.create({ data: { competitorId: c.id, kind: "campaign", summary: `Admission messaging on website: ${ex.admissionSnippets[0].slice(0, 200)}`, sourceUrl: c.website, data: { snippets: ex.admissionSnippets } } });
          if (last) changes.push(`${c.name}: admission messaging on website`);
        }
      }
    } else {
      await prisma.competitorObservation.create({ data: { competitorId: c.id, kind: "note", summary: `Website not fetched: ${page.reason ?? `HTTP ${page.status}`}`, sourceUrl: c.website } });
    }
  }
  if (c.instagramUsername) {
    const m = await instagramDiscovery(c.instagramUsername).catch(() => null);
    if (m) {
      await prisma.competitorObservation.create({ data: { competitorId: c.id, kind: "metrics", summary: `Instagram: ${m.followers ?? "?"} followers, ~${m.postsPerWeek?.toFixed(1) ?? "?"} posts/week, avg ${m.avgLikes?.toFixed(0) ?? "?"} likes`, data: m as object, sourceUrl: c.instagramUrl } });
      const prevFollowers = c.followers;
      await prisma.competitor.update({ where: { id: c.id }, data: { followers: m.followers ?? c.followers, postingFrequency: m.postsPerWeek ? `${m.postsPerWeek.toFixed(1)} posts/week (Instagram)` : c.postingFrequency, engagementNotes: m.avgLikes != null ? `Avg ${m.avgLikes.toFixed(0)} likes, ${m.avgComments?.toFixed(1)} comments per post (last ${m.captions.length} posts)` : c.engagementNotes, lastResearchedAt: new Date() } });
      if (m.admissionPosts >= 2) changes.push(`${c.name}: running an admissions push on Instagram (${m.admissionPosts} of last ${m.captions.length} posts)`);
      if (prevFollowers && m.followers && m.followers - prevFollowers > prevFollowers * 0.05) changes.push(`${c.name}: Instagram followers grew ${m.followers - prevFollowers}`);
    }
  }
  await prisma.competitor.update({ where: { id: c.id }, data: { lastResearchedAt: new Date() } });
  return changes;
}

/** Aggregate view for the dashboard and strategy prompts. */
export async function competitorSummary() {
  const all = await prisma.competitor.findMany({ where: { active: true }, orderBy: { distanceKm: "asc" } });
  const recent = await prisma.competitorObservation.findMany({ orderBy: { observedAt: "desc" }, take: 8, include: { competitor: { select: { name: true } } } });
  const themes = new Map<string, number>();
  for (const c of all) for (const t of c.contentThemes) themes.set(t, (themes.get(t) ?? 0) + 1);
  const gaps = new Map<string, number>();
  for (const c of all) for (const o of c.opportunities) gaps.set(o, (gaps.get(o) ?? 0) + 1);
  return {
    tracked: all.length,
    withInstagram: all.filter((c) => c.instagramUrl).length,
    withWebsite: all.filter((c) => c.website).length,
    topThemes: [...themes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ({ theme: k, schools: v })),
    opportunities: [...gaps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k),
    recent: recent.map((r) => ({ school: r.competitor.name, kind: r.kind, summary: r.summary, at: r.observedAt })),
  };
}
