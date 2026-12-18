import { spawn } from "node:child_process";
import sharp from "sharp";
import { z } from "zod";
import { ai } from "../ai/router.js";
import { AiUnavailableError } from "../ai/types.js";
import { prisma } from "../lib/db.js";
import { logger } from "../lib/logger.js";
import { currentOrgId } from "../lib/tenant.js";
import { graph } from "../meta/graph.js";
import { pageToken, tokenParams } from "../meta/oauth.js";
import type { Competitor } from "../generated/prisma/client.js";

/**
 * Competitor media research. Reads competitors' public posts through official Meta APIs (Instagram Business
 * Discovery; Facebook Page posts where the app has access), looks at each picture, carousel and Reel, and keeps
 * only DERIVED attributes (design type, layout, colours, text amount, people, pace…), engagement numbers and the
 * link to the post. Their pictures are never stored or reused: we learn what works and design our own.
 */

export interface PaletteColour { hex: string; share: number }
export interface Visual { brightness: number; saturation: number; contrast: number }

const MAX_BYTES = 8 * 1024 * 1024;

async function download(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25_000) });
    if (!res.ok) return null;
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > MAX_BYTES ? null : buf;
  } catch {
    return null;
  }
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** Dominant colours (up to 6, with their share of the picture) and overall brightness/saturation/contrast. */
export async function analysePixels(img: Buffer): Promise<{ palette: PaletteColour[]; visual: Visual; width: number; height: number }> {
  const meta = await sharp(img).metadata();
  const { data, info } = await sharp(img).resize(64, 64, { fit: "inside" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let lumSum = 0, lumSq = 0, satSum = 0;
  const px = info.width * info.height;
  for (let i = 0; i < data.length; i += 3) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += b;
    buckets.set(key, e);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumSum += lum; lumSq += lum * lum;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    satSum += mx ? (mx - mn) / mx : 0;
  }
  const palette = [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, 6)
    .map((e) => ({ hex: hex(e.r / e.n, e.g / e.n, e.b / e.n), share: Math.round((e.n / px) * 100) / 100 }))
    .filter((c) => c.share >= 0.03);
  const mean = lumSum / px;
  return {
    palette,
    visual: { brightness: Math.round((mean / 255) * 100) / 100, saturation: Math.round((satSum / px) * 100) / 100, contrast: Math.round((Math.sqrt(Math.max(0, lumSq / px - mean * mean)) / 128) * 100) / 100 },
    width: meta.width ?? 0, height: meta.height ?? 0,
  };
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    const out: Buffer[] = [];
    const t = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stdout.on("data", (d) => out.push(d));
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => { clearTimeout(t); code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} exited ${code}`)); });
  });
}

/** Reel length and three frames (opening hook, middle, end), read straight from the video address without saving it. */
async function reelFrames(url: string): Promise<{ durationSec: number | null; frames: Buffer[] }> {
  let durationSec: number | null = null;
  try {
    const out = await run(process.env.FFPROBE_PATH ?? "ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", url], 30_000);
    durationSec = parseFloat(out.toString()) || null;
  } catch { /* duration unknown */ }
  const frames: Buffer[] = [];
  const times = durationSec ? [0.8, durationSec * 0.45, Math.max(1, durationSec - 1.5)] : [0.8];
  for (const t of times) {
    try {
      const f = await run(process.env.FFMPEG_PATH ?? "ffmpeg", ["-v", "error", "-threads", "1", "-ss", t.toFixed(2), "-i", url, "-frames:v", "1", "-vf", "scale=540:-2", "-f", "image2pipe", "-vcodec", "mjpeg", "-"], 40_000);
      if (f.length) frames.push(f);
    } catch { /* skip this frame */ }
  }
  return { durationSec, frames };
}

export const PostDesignSchema = z.object({
  designType: z.string(),
  layout: z.string(),
  textAmount: z.string(),
  headlineIdea: z.string(),
  fontStyle: z.string(),
  colourMood: z.string(),
  people: z.string(),
  imageKind: z.string(),
  logoPlacement: z.string(),
  contactShown: z.boolean(),
  ctaType: z.string(),
  topic: z.string(),
  quality: z.number(),
  reelHook: z.string(),
  reelPace: z.string(),
  whatWorks: z.string(),
  weakness: z.string(),
});
export type PostDesign = z.infer<typeof PostDesignSchema>;

const VISION_SYSTEM = `You are a social media design analyst for a school in Bihar, India. You study competitor posts to learn which design choices work.
Describe ONLY design and communication attributes, in short plain English. Never copy their text word for word (paraphrase the headline idea in a few words), never identify people.
Field guide:
- designType: one of photo, photo with text overlay, graphic poster, collage, infographic, quote card, festival greeting, achievement/result card, admission poster, video
- layout: where the main elements sit (e.g. "full-bleed photo, headline band at bottom, logo top-left")
- textAmount: none | low | medium | heavy (heavy = many lines of text)
- fontStyle: e.g. bold sans, serif, script, mixed decorative
- colourMood: e.g. bright saturated red-yellow, calm blue-white, dark premium
- people: none | students | teachers | parents | mixed | crowd at event
- imageKind: real campus photo | stock-looking photo | AI-looking image | illustration | graphic only
- logoPlacement: e.g. top-left, centre, bottom band, none
- ctaType: none | call/WhatsApp number | visit campus | register/admission | follow/like | link
- topic: what the post is about in 2–5 words
- quality: 1 (amateur) to 5 (professional agency level)
- reelHook / reelPace: for videos only (what the first second shows; slow, medium or fast cuts); otherwise ""
- whatWorks / weakness: one sentence each, specific to the design.`;

async function analyseDesign(images: Buffer[], kind: string, caption: string, extra: string): Promise<PostDesign | null> {
  const small = await Promise.all(images.slice(0, 4).map((b) => sharp(b).resize(768, 768, { fit: "inside" }).jpeg({ quality: 78 }).toBuffer()));
  try {
    const r = await ai.text({
      purpose: "competitor_media", system: VISION_SYSTEM, schema: PostDesignSchema, maxTokens: 1500, effort: "low",
      images: small.map((data) => ({ mimeType: "image/jpeg", data })),
      prompt: `A competitor school's ${kind} post${images.length > 1 ? ` (${images.length} pictures: ${kind === "REEL" ? "opening, middle and closing frames" : "carousel slides in order"})` : ""}.${extra}\nCaption start (context only, do not copy): ${caption.slice(0, 300) || "(none)"}\nReturn JSON with every field.`,
    });
    return r.json ?? null;
  } catch (err) {
    if (!(err instanceof AiUnavailableError)) logger.info({ err: (err as Error).message }, "competitor design analysis failed");
    return null;
  }
}

interface IgMedia {
  id: string; caption?: string; media_type: string; media_product_type?: string; media_url?: string; thumbnail_url?: string; permalink?: string;
  timestamp: string; like_count?: number; comments_count?: number; children?: { data: { media_type: string; media_url?: string; thumbnail_url?: string }[] };
}
export interface IgProfile { username: string; name?: string; biography?: string; website?: string; followers_count?: number; media_count?: number; profile_picture_url?: string; media?: { data: IgMedia[] } }

async function connectedInstagram() {
  return prisma.socialAccount.findFirst({ where: { platform: "INSTAGRAM", active: true } });
}

/** Official Business Discovery: profile and recent posts of another professional Instagram account. */
export async function instagramProfile(username: string, mediaLimit = 12): Promise<IgProfile | null> {
  const ig = await connectedInstagram();
  if (!ig) throw new Error("Connect your Instagram account first: competitor posts are read through it.");
  const token = await pageToken(ig.id);
  const media = mediaLimit > 0 ? `,media.limit(${mediaLimit}){id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children{media_type,media_url,thumbnail_url}}` : "";
  const r = await graph.get<{ business_discovery?: IgProfile }>(ig.externalId, {
    fields: `business_discovery.username(${username.replace(/[^A-Za-z0-9_.]/g, "")}){username,name,biography,website,followers_count,media_count,profile_picture_url${media}}`,
    ...tokenParams(token),
  });
  return r.business_discovery ?? null;
}

interface Candidate {
  platform: "INSTAGRAM" | "FACEBOOK"; externalId: string; mediaType: string; permalink?: string; postedAt?: Date; likes?: number; comments?: number;
  caption: string; imageUrls: string[]; videoUrl?: string; slides?: number;
}

function igCandidates(media: IgMedia[]): Candidate[] {
  return media.map((m) => {
    const isReel = m.media_type === "VIDEO";
    const children = m.children?.data ?? [];
    const imageUrls = m.media_type === "CAROUSEL_ALBUM"
      ? children.slice(0, 3).map((c) => (c.media_type === "VIDEO" ? c.thumbnail_url : c.media_url)).filter((u): u is string => !!u)
      : [isReel ? m.thumbnail_url : m.media_url].filter((u): u is string => !!u);
    return {
      platform: "INSTAGRAM", externalId: m.id, mediaType: isReel ? "REEL" : m.media_type === "CAROUSEL_ALBUM" ? "CAROUSEL" : "IMAGE",
      permalink: m.permalink, postedAt: new Date(m.timestamp), likes: m.like_count, comments: m.comments_count, caption: m.caption ?? "",
      imageUrls, videoUrl: isReel ? m.media_url : undefined, slides: m.media_type === "CAROUSEL_ALBUM" ? children.length : undefined,
    };
  });
}

/** Page id or username from a facebook.com address. */
export function facebookPageRef(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    if (!/facebook\.com$/i.test(u.hostname.replace(/^(www|m|web)\./, ""))) return null;
    const id = u.searchParams.get("id");
    if (id) return id;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts[0] === "pages") return parts[parts.length - 1] ?? null;
    const p = parts[0];
    return p && !["sharer", "sharer.php", "plugins", "dialog", "tr", "profile.php", "groups", "watch", "events"].includes(p) ? p : null;
  } catch {
    return null;
  }
}

/**
 * Facebook Page posts of another Page. Meta only allows this with the "Page Public Content Access" feature; until the
 * app has it the call fails with a permission error and we say so instead of scraping.
 */
async function facebookCandidates(c: Competitor): Promise<{ items: Candidate[]; note?: string }> {
  const ref = facebookPageRef(c.facebookUrl);
  if (!ref) return { items: [] };
  const fb = await prisma.socialAccount.findFirst({ where: { platform: "FACEBOOK", active: true } });
  if (!fb) return { items: [], note: "Facebook not connected" };
  try {
    const token = await pageToken(fb.id);
    const r = await graph.get<{ posts?: { data: { id: string; message?: string; full_picture?: string; created_time: string; permalink_url?: string; attachments?: { data: { media_type?: string; subattachments?: { data: { media?: { image?: { src?: string } } }[] } }[] }; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }[] } }>(ref, {
      fields: "posts.limit(8){id,message,full_picture,created_time,permalink_url,attachments{media_type,subattachments.limit(3){media}},reactions.summary(true).limit(0),comments.summary(true).limit(0)}",
      ...tokenParams(token),
    });
    const items = (r.posts?.data ?? []).filter((p) => p.full_picture).map<Candidate>((p) => {
      const att = p.attachments?.data?.[0];
      const subs = (att?.subattachments?.data ?? []).map((s) => s.media?.image?.src).filter((u): u is string => !!u);
      return {
        platform: "FACEBOOK", externalId: p.id, mediaType: att?.media_type === "video" ? "VIDEO" : subs.length > 1 ? "CAROUSEL" : "IMAGE",
        permalink: p.permalink_url, postedAt: new Date(p.created_time), likes: p.reactions?.summary?.total_count, comments: p.comments?.summary?.total_count,
        caption: p.message ?? "", imageUrls: subs.length > 1 ? subs.slice(0, 3) : [p.full_picture!], slides: subs.length > 1 ? subs.length : undefined,
      };
    });
    return { items };
  } catch (err) {
    const msg = (err as Error).message;
    return { items: [], note: /permission|Public Content|\(#10\)|\(#100\)|does not exist|cannot be loaded/i.test(msg) ? "Facebook Page posts need Meta's 'Page Public Content Access' feature (separate App Review)" : `Facebook posts not read: ${msg.slice(0, 160)}` };
  }
}

async function analyseCandidate(c: Competitor, cand: Candidate, followers: number | null, withVision: boolean) {
  const existing = await prisma.competitorPost.findUnique({ where: { competitorId_externalId: { competitorId: c.id, externalId: cand.externalId } } });
  const engagement = followers && (cand.likes != null || cand.comments != null) ? ((cand.likes ?? 0) + (cand.comments ?? 0)) / followers : null;
  const base = {
    platform: cand.platform, mediaType: cand.mediaType, permalink: cand.permalink ?? null, postedAt: cand.postedAt ?? null, likes: cand.likes ?? null,
    comments: cand.comments ?? null, engagementRate: engagement, captionExcerpt: cand.caption.slice(0, 160) || null, slides: cand.slides ?? null,
  };
  if (existing?.analyzedAt && (existing.attributes || !withVision)) {
    await prisma.competitorPost.update({ where: { id: existing.id }, data: { likes: base.likes, comments: base.comments, engagementRate: base.engagementRate } });
    return { analysed: false };
  }
  const images: Buffer[] = [];
  let durationSec: number | null = null;
  if (cand.videoUrl) {
    const r = await reelFrames(cand.videoUrl);
    durationSec = r.durationSec;
    images.push(...r.frames);
  }
  if (!images.length) for (const u of cand.imageUrls) { const b = await download(u); if (b) images.push(b); }
  if (!images.length) {
    await prisma.competitorPost.upsert({ where: { competitorId_externalId: { competitorId: c.id, externalId: cand.externalId } }, create: { competitorId: c.id, externalId: cand.externalId, ...base }, update: base });
    return { analysed: false };
  }
  const px = await analysePixels(images[0]).catch(() => null);
  const attributes = withVision ? await analyseDesign(images, cand.mediaType, cand.caption, durationSec ? ` Video length ${durationSec.toFixed(0)} s.` : "") : null;
  const data = { ...base, durationSec, width: px?.width ?? null, height: px?.height ?? null, palette: (px?.palette as object[] | undefined) ?? undefined, visual: (px?.visual as object | undefined) ?? undefined, attributes: (attributes as object | null) ?? undefined, analyzedAt: new Date() };
  await prisma.competitorPost.upsert({ where: { competitorId_externalId: { competitorId: c.id, externalId: cand.externalId } }, create: { competitorId: c.id, externalId: cand.externalId, ...data }, update: data });
  return { analysed: !!attributes };
}

/** Reads and analyses one competitor's recent posts. Returns what happened, for the report and the UI. */
export async function researchCompetitorMedia(c: Competitor, opts: { limit?: number; vision?: boolean } = {}): Promise<{ posts: number; analysed: number; notes: string[] }> {
  const notes: string[] = [];
  const limit = opts.limit ?? 12;
  const withVision = opts.vision ?? true;
  const candidates: Candidate[] = [];
  let followers = c.followers ?? null;
  if (c.instagramUsername) {
    try {
      const p = await instagramProfile(c.instagramUsername, limit);
      if (p) {
        followers = p.followers_count ?? followers;
        candidates.push(...igCandidates(p.media?.data ?? []));
        await prisma.competitor.update({ where: { id: c.id }, data: { followers: p.followers_count ?? c.followers, lastResearchedAt: new Date() } });
      } else notes.push("Instagram account not found");
    } catch (err) {
      const msg = (err as Error).message;
      notes.push(/Invalid user id|Cannot find User|not.*business|\(#110\)/i.test(msg) ? `Instagram @${c.instagramUsername} is not a public Business/Creator account (Meta only shares those)` : `Instagram: ${msg.slice(0, 160)}`);
    }
  } else notes.push("No Instagram handle yet");
  const fb = await facebookCandidates(c);
  candidates.push(...fb.items);
  if (fb.note) notes.push(fb.note);
  let analysed = 0;
  // Reels cost the most (three frames), so analyse at most 4 per run; the rest wait for the next run.
  let reels = 0;
  for (const cand of candidates) {
    if (cand.mediaType === "REEL" && ++reels > 4) continue;
    try {
      const r = await analyseCandidate(c, cand, followers, withVision);
      if (r.analysed) { analysed++; await new Promise((res) => setTimeout(res, 4000)); } // stay inside free-tier rate limits
    } catch (err) {
      logger.info({ competitor: c.name, post: cand.externalId, err: (err as Error).message }, "competitor post analysis failed");
    }
  }
  return { posts: candidates.length, analysed, notes };
}

// ───────────────────────── Design benchmark (what to do to compete) ─────────────────────────

export const BriefSchema = z.object({
  summary: z.string(),
  whatWorks: z.array(z.string()),
  gaps: z.array(z.string()),
  recommendations: z.array(z.string()),
  preferredLayouts: z.array(z.string()),
  headlineMaxWords: z.number(),
  textDensity: z.string(),
  colourAdvice: z.string(),
  reelTargetSeconds: z.number(),
  reelHookAdvice: z.string(),
});
export type DesignBrief = z.infer<typeof BriefSchema> & { generatedAt: string; basedOnPosts: number; stats: Record<string, unknown> };

const briefKey = () => `designBrief:${currentOrgId()}`;
const OUR_LAYOUTS = ["classic", "top", "panel", "card", "centered", "side"];

export async function getDesignBrief(): Promise<DesignBrief | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: briefKey() } });
  return (row?.value as DesignBrief | undefined) ?? null;
}

type PostRow = Awaited<ReturnType<typeof loadAnalysed>>[number];
async function loadAnalysed() {
  return prisma.competitorPost.findMany({
    where: { analyzedAt: { not: null }, competitor: { active: true }, OR: [{ postedAt: null }, { postedAt: { gte: new Date(Date.now() - 180 * 86400_000) } }] },
    include: { competitor: { select: { name: true } } }, orderBy: { postedAt: "desc" }, take: 400,
  });
}

function median(xs: number[]) { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; }

export function briefStats(rows: PostRow[]) {
  const count = (f: (r: PostRow) => string | undefined) => {
    const m = new Map<string, { n: number; eng: number[] }>();
    for (const r of rows) {
      const k = (f(r) ?? "").toLowerCase().trim();
      if (!k) continue;
      const e = m.get(k) ?? { n: 0, eng: [] };
      e.n++;
      if (r.engagementRate != null) e.eng.push(r.engagementRate);
      m.set(k, e);
    }
    return [...m.entries()].map(([k, v]) => ({ value: k, posts: v.n, medianEngagementPct: v.eng.length ? Math.round((median(v.eng)! * 10000)) / 100 : null })).sort((a, b) => b.posts - a.posts).slice(0, 8);
  };
  const attr = (r: PostRow) => (r.attributes ?? {}) as Partial<PostDesign>;
  const colours = new Map<string, number>();
  for (const r of rows) for (const c of ((r.palette as PaletteColour[] | null) ?? []).slice(0, 3)) colours.set(c.hex, (colours.get(c.hex) ?? 0) + c.share);
  const top = [...rows].filter((r) => r.engagementRate != null).sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0)).slice(0, 10);
  const vis = rows.map((r) => r.visual as Visual | null).filter((v): v is Visual => !!v);
  return {
    posts: rows.length,
    schools: new Set(rows.map((r) => r.competitor.name)).size,
    mediaTypes: count((r) => r.mediaType),
    designTypes: count((r) => attr(r).designType),
    textAmount: count((r) => attr(r).textAmount),
    imageKind: count((r) => attr(r).imageKind),
    people: count((r) => attr(r).people),
    ctaType: count((r) => attr(r).ctaType),
    topics: count((r) => attr(r).topic),
    reelMedianSeconds: median(rows.filter((r) => r.durationSec).map((r) => r.durationSec!)),
    avgQuality: rows.length ? Math.round((rows.reduce((a, r) => a + (attr(r).quality ?? 0), 0) / rows.length) * 10) / 10 : null,
    avgBrightness: vis.length ? Math.round((vis.reduce((a, v) => a + v.brightness, 0) / vis.length) * 100) / 100 : null,
    avgSaturation: vis.length ? Math.round((vis.reduce((a, v) => a + v.saturation, 0) / vis.length) * 100) / 100 : null,
    commonColours: [...colours.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([h]) => h),
    topPosts: top.map((r) => ({ school: r.competitor.name, type: r.mediaType, engagementPct: Math.round((r.engagementRate ?? 0) * 10000) / 100, permalink: r.permalink, design: attr(r).designType, layout: attr(r).layout, colour: attr(r).colourMood, text: attr(r).textAmount, works: attr(r).whatWorks, hook: attr(r).reelHook, seconds: r.durationSec })),
  };
}

/** Rebuilds the design benchmark from the analysed posts and stores it for the generator. */
export async function buildDesignBrief(): Promise<DesignBrief | null> {
  const rows = await loadAnalysed();
  if (rows.length < 3) return null;
  const stats = briefStats(rows);
  const school = await prisma.schoolProfile.findFirst();
  let brief: z.infer<typeof BriefSchema> | null = null;
  try {
    const r = await ai.text({
      purpose: "competitor_design_brief", schema: BriefSchema, maxTokens: 3000, effort: "medium",
      system: "You are a creative director for a school's Facebook and Instagram. From statistics about competitor schools' recent posts, write a practical design brief so our posts look better and stand out. Never suggest copying a competitor's design, text or picture; recommend what to do differently and better. Plain English, short items.",
      prompt: `Our school: ${school?.name ?? "our school"}, ${school?.city ?? "Gaya"}, Bihar. Our template layouts available: ${OUR_LAYOUTS.join(", ")} (classic = photo with headline band at the bottom; top = headline over the top of the photo; panel = coloured panel beside the photo; card = framed photo on a colour card; centered = big centred headline over a darkened photo; side = text column on one side).
Competitor statistics (engagement = likes+comments per follower):
${JSON.stringify(stats, null, 1).slice(0, 12000)}
Return JSON: summary (3–4 sentences), whatWorks (what gets them the most engagement), gaps (what none of them do well that we can own), recommendations (6–10 concrete design rules for our posts: layout, text amount, colours, photos vs graphics, people, CTA, carousels and Reels), preferredLayouts (2–4 of our layout names that best fit), headlineMaxWords (3–9), textDensity (low|medium), colourAdvice (one sentence), reelTargetSeconds (10–45), reelHookAdvice (one sentence about the first 2 seconds).`,
    });
    brief = r.json ?? null;
  } catch (err) {
    logger.info({ err: (err as Error).message }, "design brief AI unavailable, using the statistics only");
  }
  if (!brief) {
    const reel = stats.reelMedianSeconds ?? 20;
    brief = {
      summary: `Based on ${stats.posts} recent posts from ${stats.schools} school${stats.schools === 1 ? "" : "s"}. Most common: ${stats.designTypes.slice(0, 2).map((d) => d.value).join(", ") || "photo posts"}.`,
      whatWorks: stats.topPosts.slice(0, 3).map((t) => `${t.design ?? t.type}: ${t.works ?? ""}`.trim()),
      gaps: [], recommendations: ["Keep on-image text short and large", "Prefer real campus photos over graphics", "Show the WhatsApp number on every post"],
      preferredLayouts: ["classic", "centered"], headlineMaxWords: 7, textDensity: "low", colourAdvice: "Use the brand colours with one strong accent.",
      reelTargetSeconds: Math.min(45, Math.max(12, Math.round(reel))), reelHookAdvice: "Open with movement and a 3–5 word question on screen in the first second.",
    };
  }
  brief.preferredLayouts = brief.preferredLayouts.filter((l) => OUR_LAYOUTS.includes(l));
  brief.headlineMaxWords = Math.min(9, Math.max(3, Math.round(brief.headlineMaxWords)));
  brief.reelTargetSeconds = Math.min(60, Math.max(8, Math.round(brief.reelTargetSeconds)));
  const full: DesignBrief = { ...brief, generatedAt: new Date().toISOString(), basedOnPosts: stats.posts, stats };
  await prisma.systemSetting.upsert({ where: { key: briefKey() }, create: { key: briefKey(), value: full as object }, update: { value: full as object } });
  return full;
}

/** Short text block for caption, picture and Reel prompts. */
export function briefForPrompt(b: DesignBrief | null): string {
  if (!b) return "";
  return `Competitive design brief (from ${b.basedOnPosts} recent posts of competing schools; beat them, never copy them, never mention them):
- ${b.recommendations.slice(0, 8).join("\n- ")}
- On-image headline at most ${b.headlineMaxWords} words; text density ${b.textDensity}. ${b.colourAdvice}
- Reels: about ${b.reelTargetSeconds} seconds in total. ${b.reelHookAdvice}`;
}
