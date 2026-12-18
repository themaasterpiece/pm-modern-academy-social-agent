import { z } from "zod";
import { ai } from "../ai/router.js";
import { AiUnavailableError } from "../ai/types.js";
import { prisma } from "../lib/db.js";
import { logger } from "../lib/logger.js";
import { politeFetch, USER_AGENT } from "./competitors.js";
import { instagramProfile } from "./media.js";

/**
 * Fills in a competitor's details from whatever the admin typed (name, Instagram handle, CBSE affiliation number,
 * website or Facebook page). Sources, in order of trust: CBSE SARAS (official affiliation register), the school's
 * own website (links to its pages), Instagram Business Discovery (official API), then web search by AI, which is
 * labelled as such so the admin checks it before saving.
 */

const SARAS = "https://saras.cbse.gov.in/SARAS/AffiliatedList";

export interface SarasSchool {
  affiliation: string; name: string; state?: string; district?: string; address?: string; pinCode?: string; website?: string;
  founded?: string; principal?: string; status?: string; trust?: string; url: string;
}

const clean = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

function htmlLines(html: string): string[] {
  return html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "").split(/<[^>]+>/).map(clean).filter(Boolean);
}

/** Parses a SARAS "Details of the school" page: each label is followed by its value. */
export function parseSarasDetails(html: string, affiliation: string): SarasSchool | null {
  const lines = htmlLines(html);
  const after = (label: RegExp) => { const i = lines.findIndex((l) => label.test(l)); return i >= 0 && lines[i + 1] ? lines[i + 1] : undefined; };
  const name = after(/^Name of Institution$/i);
  if (!name) return null;
  const site = after(/^Website$/i);
  return {
    affiliation: after(/^Affiliation Number$/i)?.replace(/\D/g, "") || affiliation, name,
    state: after(/^State$/i), district: after(/^District$/i), address: after(/^Postal Address$/i), pinCode: after(/^Pin Code$/i)?.replace(/\D/g, "") || undefined,
    website: site && !/^(Year of Foundation|na|nil|-)$/i.test(site) && /\./.test(site) ? site : undefined,
    founded: after(/^Year of Foundation$/i), principal: after(/^Name of Principal/i), status: after(/^Status of The School$/i), trust: after(/^Name of Trust/i),
    url: `${SARAS}/AfflicationDetails/${affiliation}`,
  };
}

/** Parses the SARAS keyword search result table. */
export function parseSarasList(html: string): SarasSchool[] {
  const out: SarasSchool[] = [];
  for (const row of html.split(/<tr>/i).slice(1)) {
    const aff = row.match(/Aff\. No\. :<\/b>\s*(\d+)/i)?.[1];
    const name = row.match(/<b>Name : <\/b>([^<]*)/i)?.[1];
    if (!aff || !name) continue;
    const site = clean(row.match(/<b>Website : <\/b>([^<]*)/i)?.[1] ?? "");
    out.push({
      affiliation: aff, name: clean(name), state: clean(row.match(/<b>State : <\/b>([^<]*)/i)?.[1] ?? "") || undefined,
      district: clean(row.match(/<b>District : <\/b>([^<]*)/i)?.[1] ?? "") || undefined, address: clean(row.match(/<b>Address : <\/b>([^<]*)/i)?.[1] ?? "") || undefined,
      principal: clean(row.match(/Head\/Principal Name: <\/b>([^<]*)/i)?.[1] ?? "") || undefined, website: site && /\./.test(site) ? site : undefined,
      url: `${SARAS}/AfflicationDetails/${aff}`,
    });
  }
  return out;
}

export async function sarasByAffiliation(affiliation: string): Promise<SarasSchool | null> {
  const no = affiliation.replace(/\D/g, "");
  if (!no) return null;
  const page = await politeFetch(`${SARAS}/AfflicationDetails/${no}`);
  return page.ok ? parseSarasDetails(page.text, no) : null;
}

/** Keyword search on SARAS (name or address), the way its own search form does it. */
export async function sarasSearch(keyword: string): Promise<SarasSchool[]> {
  const url = `${SARAS}/ListOfSchdirReport`;
  const first = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(25_000) });
  const html = await first.text();
  const token = html.match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)?.[1];
  const cookies = (first.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!token) return [];
  const form = new URLSearchParams({
    MainRadioValue: "Keyword_wise", InstName_orAddress: keyword.slice(0, 80), RegiAffNo: "0", State: "0", District: "", Region: "0", SchoolStatusWise: "0",
    __Invariant: "RegiAffNo", __RequestVerificationToken: token,
  });
  await new Promise((r) => setTimeout(r, 1500));
  const res = await fetch(url, { method: "POST", body: form, headers: { "user-agent": USER_AGENT, cookie: cookies, referer: url, "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(40_000) });
  return res.ok ? parseSarasList(await res.text()) : [];
}

const IG_SKIP = new Set(["p", "reel", "reels", "explore", "accounts", "stories", "tv", "share", "direct", "about", "developer", "legal"]);
const FB_SKIP = new Set(["sharer", "sharer.php", "plugins", "dialog", "tr", "groups", "watch", "events", "share", "login", "home.php", "policies", "help", "privacy"]);

/** Instagram handles and Facebook page addresses linked from a page's HTML. */
export function socialLinks(html: string): { instagram: string[]; facebook: string[] } {
  const ig = new Set<string>();
  const fb = new Set<string>();
  for (const m of html.matchAll(/instagram\.com\/([A-Za-z0-9_.]{2,30})/gi)) if (!IG_SKIP.has(m[1].toLowerCase())) ig.add(m[1].toLowerCase().replace(/\.+$/, ""));
  for (const m of html.matchAll(/facebook\.com\/((?:profile\.php\?id=\d+)|(?:pages\/[^"'\s<>?#\\]+\/\d+)|[A-Za-z0-9.\-]{3,80})/gi)) {
    const p = m[1].replace(/[\\/]+$/, "");
    if (!FB_SKIP.has(p.toLowerCase())) fb.add(`https://www.facebook.com/${p}`);
  }
  return { instagram: [...ig], facebook: [...fb] };
}

const STOP = new Set(["school", "public", "the", "of", "and", "academy", "international", "high", "senior", "secondary", "residential", "complex", "national", "english", "memorial", "campus", "area"]);
const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));

/** How well an Instagram account matches the school: name words, city, website. */
export function matchScore(school: { name: string; city?: string; website?: string }, p: { username: string; name?: string; biography?: string; website?: string }): number {
  const hay = `${p.username} ${p.name ?? ""} ${p.biography ?? ""}`.toLowerCase();
  const nameTokens = tokens(school.name);
  let score = nameTokens.filter((t) => hay.includes(t)).length / Math.max(1, nameTokens.length);
  const initials = school.name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && w.length > 1).map((w) => w[0].toLowerCase()).join("");
  if (initials.length >= 2 && p.username.toLowerCase().includes(initials)) score += 0.4;
  if (school.city && hay.includes(school.city.toLowerCase())) score += 0.5;
  const host = (u?: string) => u?.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  if (school.website && p.website && host(school.website) === host(p.website)) score += 1.5;
  return score;
}

export interface LookupInput { name?: string; instagramUsername?: string; affiliation?: string; website?: string; facebookUrl?: string }
export interface LookupResult {
  name?: string; instagramUsername?: string; instagramUrl?: string; facebookUrl?: string; website?: string; cbseAffiliation?: string; affiliationVerified: boolean;
  address?: string; locality?: string; followers?: number; principal?: string; founded?: string; classesOffered?: string;
  sources: { url: string; what: string }[]; notes: string[]; candidates?: { name: string; affiliation: string; district?: string }[];
}

const normHandle = (h?: string) => h?.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").split(/[/?#]/)[0].toLowerCase() || undefined;
const normSite = (s?: string) => (s ? (s.startsWith("http") ? s : `https://${s}`).replace(/\/+$/, "") : undefined);

const WebSchema = z.object({ name: z.string(), website: z.string(), instagramUsername: z.string(), facebookUrl: z.string(), cbseAffiliation: z.string(), address: z.string(), sources: z.array(z.string()) });

export async function lookupCompetitor(input: LookupInput): Promise<LookupResult> {
  const out: LookupResult = { affiliationVerified: false, sources: [], notes: [] };
  const school = await prisma.schoolProfile.findFirst();
  const city = school?.city ?? "Gaya";
  out.name = input.name?.trim() || undefined;
  out.instagramUsername = normHandle(input.instagramUsername);
  out.website = normSite(input.website?.trim());
  out.facebookUrl = input.facebookUrl?.trim() || undefined;

  // 1. Affiliation number → official CBSE record.
  if (input.affiliation?.trim()) {
    try {
      const s = await sarasByAffiliation(input.affiliation);
      if (s) {
        out.name ??= s.name; out.cbseAffiliation = s.affiliation; out.affiliationVerified = true;
        out.address = [s.address, s.district, s.state, s.pinCode].filter(Boolean).join(", ");
        out.website ??= normSite(s.website); out.principal = s.principal; out.founded = s.founded; out.classesOffered = s.status;
        out.sources.push({ url: s.url, what: "CBSE SARAS affiliation record" });
      } else out.notes.push(`CBSE SARAS has no school with affiliation number ${input.affiliation}`);
    } catch (err) { out.notes.push(`CBSE SARAS not reachable: ${(err as Error).message}`); }
  }

  // 2. Instagram handle → official Business Discovery profile.
  const tryInstagram = async (handle: string) => {
    try { return await instagramProfile(handle, 0); } catch { return null; }
  };
  if (out.instagramUsername) {
    const p = await tryInstagram(out.instagramUsername);
    if (p) {
      out.name ??= p.name; out.followers = p.followers_count; out.website ??= normSite(p.website);
      out.sources.push({ url: `https://www.instagram.com/${p.username}/`, what: "Instagram profile (Meta Business Discovery)" });
    } else out.notes.push(`Instagram @${out.instagramUsername}: not found as a public Business/Creator account (Meta only shares those)`);
  }

  // 3. Name only → SARAS keyword search, preferring schools in our district.
  if (!out.cbseAffiliation && out.name) {
    try {
      const list = await sarasSearch(tokens(out.name).slice(0, 4).join(" ") || out.name);
      const scored = list.map((s) => ({ s, score: matchScore({ name: out.name!, city }, { username: "", name: s.name, biography: `${s.district ?? ""} ${s.address ?? ""}` }) + (s.district?.toLowerCase() === city.toLowerCase() ? 1 : 0) })).sort((a, b) => b.score - a.score);
      out.candidates = scored.slice(0, 5).map(({ s }) => ({ name: s.name, affiliation: s.affiliation, district: s.district }));
      const best = scored[0];
      if (best && best.score >= 1.5 && best.s.district?.toLowerCase() === city.toLowerCase()) {
        const d = (await sarasByAffiliation(best.s.affiliation)) ?? best.s;
        out.cbseAffiliation = d.affiliation; out.affiliationVerified = true;
        out.address ??= [d.address, d.district, d.state, d.pinCode].filter(Boolean).join(", ");
        out.website ??= normSite(d.website); out.principal ??= d.principal; out.founded ??= d.founded; out.classesOffered ??= d.status;
        out.sources.push({ url: d.url, what: "CBSE SARAS affiliation record (matched by name)" });
      } else if (scored.length) out.notes.push("Several CBSE schools match the name: pick the right affiliation number from the list");
    } catch (err) { out.notes.push(`CBSE SARAS search not reachable: ${(err as Error).message}`); }
  }

  // 4. The school's website → its own links to Instagram and Facebook.
  if (out.website && (!out.instagramUsername || !out.facebookUrl)) {
    const page = await politeFetch(out.website);
    if (page.ok) {
      const links = socialLinks(page.text);
      out.facebookUrl ??= links.facebook[0];
      if (!out.instagramUsername && links.instagram.length) {
        // Websites sometimes link a sister school's account: check each against the name and city.
        let best: { handle: string; score: number; followers?: number } | null = null;
        for (const h of links.instagram.slice(0, 4)) {
          const p = await tryInstagram(h);
          const score = p ? matchScore({ name: out.name ?? "", city, website: out.website }, p) : 0;
          if (p && (!best || score > best.score)) best = { handle: p.username, score, followers: p.followers_count };
        }
        if (best && best.score >= 0.8) {
          out.instagramUsername = best.handle; out.followers ??= best.followers;
          out.sources.push({ url: out.website, what: "Instagram link on the school's website" });
        } else if (links.instagram.length) out.notes.push(`Website links Instagram ${links.instagram.map((h) => `@${h}`).join(", ")}, but none matched the school clearly`);
      }
      if (out.facebookUrl && links.facebook.length) out.sources.push({ url: out.website, what: "Facebook link on the school's website" });
    } else out.notes.push(`Website not read: ${page.reason ?? `HTTP ${page.status}`}`);
  }

  // 5. Still missing something → web search by AI (marked for checking).
  const missing = [!out.instagramUsername && "Instagram", !out.facebookUrl && "Facebook page", !out.website && "website", !out.cbseAffiliation && "CBSE affiliation"].filter(Boolean) as string[];
  if (missing.length && out.name) {
    try {
      const r = await ai.text({
        purpose: "competitor_lookup", webSearch: true, cacheTtlHours: 24, schema: WebSchema, maxTokens: 2000, effort: "low",
        system: "You find official public details of a school. Use web search. Only report what a source shows; use an empty string when unsure. Never guess.",
        prompt: `School: ${out.name}${out.address ? `, ${out.address}` : `, ${city}, Bihar`}. Find its official website, Instagram username, Facebook page URL and CBSE affiliation number. Return JSON with name, website, instagramUsername, facebookUrl, cbseAffiliation, address, sources (URLs).`,
      });
      const j = r.json;
      if (j) {
        const add = (what: string) => out.sources.push({ url: j.sources[0] ?? "web search", what: `${what} (found by web search: please check)` });
        if (!out.website && j.website) { out.website = normSite(j.website); add("Website"); }
        if (!out.facebookUrl && /facebook\.com\//i.test(j.facebookUrl)) { out.facebookUrl = j.facebookUrl; add("Facebook page"); }
        if (!out.instagramUsername && normHandle(j.instagramUsername)) {
          const p = await tryInstagram(normHandle(j.instagramUsername)!);
          if (p) { out.instagramUsername = p.username; out.followers ??= p.followers_count; add("Instagram"); }
        }
        if (!out.cbseAffiliation && /^\d{5,8}$/.test(j.cbseAffiliation.trim())) {
          const s = await sarasByAffiliation(j.cbseAffiliation.trim()).catch(() => null);
          if (s && matchScore({ name: out.name, city }, { username: "", name: s.name, biography: s.district }) >= 0.5) {
            out.cbseAffiliation = s.affiliation; out.affiliationVerified = true; out.address ??= [s.address, s.district, s.state].filter(Boolean).join(", ");
            out.sources.push({ url: s.url, what: "CBSE SARAS affiliation record" });
          }
        }
        out.address ??= j.address || undefined;
      }
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) logger.info({ err: (err as Error).message }, "competitor web lookup failed");
      else out.notes.push(/quota|429|limit/i.test(err.message) ? "Web search skipped: the AI provider's free quota is used up for today" : "Web search needs a text AI provider with web search (Gemini or Claude)");
    }
  }
  if (out.instagramUsername) out.instagramUrl = `https://www.instagram.com/${out.instagramUsername}/`;
  out.locality = out.address?.split(",").slice(0, 2).join(",").trim() || undefined;
  return out;
}
