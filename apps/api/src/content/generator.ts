import { ai } from "../ai/router.js";
import { AiUnavailableError } from "../ai/types.js";
import { loadBrandContext, renderCreative, renderOverlayPng } from "../creative/compose.js";
import { artDirection } from "../creative/artDirection.js";
import { renderIllustration } from "../creative/illustration.js";
import { probeDuration, renderClipReel, videoCover, type ReelClip } from "../creative/reel.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SIZES, type TemplateName } from "../creative/templates.js";
import { PHOTO_LAYOUTS, pickLook, type Look } from "../creative/looks.js";
import { getDesignBrief } from "../research/media.js";
import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId, DEFAULT_ORG_ID, hasOrgContext, withOrg } from "../lib/tenant.js";
import { sha256 } from "../lib/crypto.js";
import { logger } from "../lib/logger.js";
import { getSettings } from "../lib/settings.js";
import { publicUrl, readMedia, saveMedia } from "../lib/storage.js";
import { toIst } from "../lib/time.js";
import { audit } from "../lib/audit.js";
import { notify } from "../notify/index.js";
import type { ContentPost, MediaAsset, Platform } from "../generated/prisma/client.js";
import { generateCopy, type Copy } from "./captions.js";
import { recordHashtagUse, selectHashtags } from "./hashtags.js";
import { checkPost } from "./safety.js";
import { CATEGORY_LABEL } from "./topics.js";
import { schedulePublishing } from "../scheduler/schedule.js";
import { snapshotVersion } from "./versions.js";
import { notifyDayIfReady } from "./approvalDay.js";

function pickLanguage(seed: string, mix: { en: number; hi: number; hinglish: number }): "en" | "hi" | "hinglish" {
  let h = 0;
  for (const c of seed) h = (h * 33 + c.charCodeAt(0)) >>> 0;
  const r = h % 100;
  if (r < mix.en) return "en";
  if (r < mix.en + mix.hinglish) return "hinglish";
  return "hi";
}

type Brand = Awaited<ReturnType<typeof loadBrandContext>>;
type Background = { data: Buffer; asset: MediaAsset; note?: string };

export const AI_NOTE = "AI-generated image";
export const STOCK_NOTE = "Representative image";

/** "pexels:123"-style ids of stock media already downloaded recently, so posts don't repeat a picture. */
async function usedStockIds(): Promise<string[]> {
  const rows = await prisma.mediaAsset.findMany({
    where: { tags: { has: "auto-stock" }, createdAt: { gte: new Date(Date.now() - 180 * 86400_000) } },
    select: { tags: true }, orderBy: { createdAt: "desc" }, take: 800,
  });
  return rows.flatMap((r) => r.tags.filter((t) => t.startsWith("stock:")).map((t) => t.slice(6)));
}

function stockLicence(r: { license: string; author: string; source: string; sourceUrl: string }) {
  return `${r.license}. By ${r.author} on ${r.source === "pexels" ? "Pexels" : "Pixabay"}: ${r.sourceUrl}`;
}

async function stockPhoto(post: ContentPost, queries: string[], size: { width: number; height: number }, seed: number, exclude: string[]): Promise<Background | null> {
  const label = CATEGORY_LABEL[post.category].toLowerCase();
  for (const query of queries.slice(0, 4)) {
    try {
      const r = await ai.stock({ purpose: `stock:${post.category}`, query, kind: "photo", orientation: size.height > size.width ? "portrait" : "square", exclude, seed, indianOnly: true });
      exclude.push(r.externalId);
      const asset = await saveMedia({
        data: r.data, mimeType: r.mimeType, origin: "LICENSED_STOCK",
        title: `Stock photo: ${query}`.slice(0, 200),
        description: "Licensed stock photograph used as a representative image. It does not show this school's students, staff or events.",
        licenseInfo: stockLicence(r), aiProvider: r.provider, aiPrompt: query,
        tags: [label, post.category.toLowerCase(), "representative", "auto-stock", `stock:${r.externalId}`],
      });
      return { data: r.data, asset, note: STOCK_NOTE };
    } catch (err) {
      if (err instanceof AiUnavailableError && !/No unused|No .*(photo|video)/i.test(err.message)) return null; // no stock provider configured/usable
    }
  }
  return null;
}

async function aiImage(post: ContentPost, prompt: string, negativePrompt: string, size: { width: number; height: number }, seed: number): Promise<Background | null> {
  const label = CATEGORY_LABEL[post.category].toLowerCase();
  try {
    const img = await ai.image({ purpose: `image:${post.category}`, prompt, negativePrompt, width: size.width, height: size.height, seed }, { allowBuiltin: false });
    const asset = await saveMedia({
      data: img.data, mimeType: img.mimeType, origin: "AI_GENERATED",
      title: `AI illustration: ${post.title}`.slice(0, 200),
      description: "AI-generated illustrative image — not a real photograph of PM Modern Academy students, staff or events.",
      tags: [label, post.category.toLowerCase(), "illustrative"], aiProvider: img.provider, aiModel: img.model, aiPrompt: prompt,
    });
    return { data: img.data, asset, note: AI_NOTE };
  } catch (err) {
    logger.info({ err: (err as Error).message }, "no AI image provider available, trying the next source");
    return null;
  }
}

/**
 * Background for a photo template, in this order:
 * 1. an approved real school photo (or admin-uploaded licensed photo) tagged with the category;
 * 2./3. licensed stock photo and AI image, in the order chosen in Settings (visualSource);
 * 4. the free built-in brand illustration.
 */
/** Words that link a real photo's tags/title to a post category, so untagged-for-category photos still get used. */
const CATEGORY_AFFINITY: Record<string, string[]> = {
  ACADEMIC: ["class", "classroom", "lab", "library", "study", "smart", "computer", "science", "book"],
  SCHOOL_LIFE: ["play", "sport", "ground", "assembly", "event", "function", "annual", "students", "activity", "dance", "music", "art"],
  PARENT_TRUST: ["building", "campus", "gate", "bus", "safety", "cctv", "teacher", "staff", "classroom"],
  ADMISSIONS: ["building", "campus", "gate", "play", "classroom", "ground", "front"],
  PARENT_EDUCATION: ["library", "book", "reading", "parent", "ptm"],
  ACHIEVEMENT: ["award", "trophy", "prize", "medal", "winner", "result", "certificate"],
  LOCAL: ["building", "campus", "gaya", "festival", "celebration", "puja"],
  BRAND: ["building", "campus", "gate", "play", "classroom", "ground"],
};

/** Words too common in scene descriptions and photo titles to say anything about a match. */
const GENERIC = new Set(["school", "schools", "academy", "modern", "student", "students", "child", "children", "kids", "india", "indian", "gaya", "bihar", "the", "and", "with", "photo", "image", "picture", "area"]);

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z\u0900-\u097f]+/).filter((w) => w.length > 2 && !GENERIC.has(w));
}

/** Words that mean the same subject, so "science" finds a photo tagged "lab" and "games" finds "play area". */
const SUBJECTS: string[][] = [
  ["science", "lab", "laboratory", "experiment", "chemistry", "physics", "biology", "microscope", "stem"],
  ["computer", "coding", "robotics", "digital", "smart", "smartboard", "technology", "laptop"],
  ["library", "book", "reading", "reader", "story", "storytelling"],
  ["classroom", "class", "lesson", "teaching", "blackboard", "whiteboard", "desk"],
  ["play", "playground", "ground", "games", "sport", "sports", "outdoor", "swing", "slide", "football", "cricket", "yoga", "running"],
  ["art", "craft", "drawing", "painting", "colour", "color"],
  ["music", "dance", "song", "singing", "instrument"],
  ["building", "campus", "gate", "front", "entrance", "infrastructure"],
  ["bus", "transport", "van", "pickup"],
  ["safety", "cctv", "security", "guard", "first-aid", "nurse"],
  ["assembly", "prayer", "morning"],
  ["award", "trophy", "prize", "medal", "winner", "certificate", "result", "topper"],
  ["festival", "celebration", "puja", "diwali", "holi", "chhath", "christmas", "independence", "republic"],
  ["teacher", "staff", "faculty", "mentor"],
  ["food", "tiffin", "lunch", "meal", "canteen", "nutrition", "healthy"],
  ["parent", "ptm", "meeting"],
  ["math", "maths", "mathematics", "abacus", "numbers"],
];
const SUBJECT_OF = new Map<string, number>(SUBJECTS.flatMap((g, i) => g.map((w) => [w, i] as [string, number])));

/** Topic keys for a text: subject groups (g:N) plus any other meaningful word, singularised. */
export function topicKeys(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of words(text)) {
    const w = raw.length > 4 && raw.endsWith("s") ? raw.slice(0, -1) : raw;
    const g = SUBJECT_OF.get(w) ?? SUBJECT_OF.get(raw);
    out.add(g === undefined ? w : `g:${g}`);
  }
  return out;
}

/**
 * The school's own approved photos, best match first. A photo is used only when its tags/title are about the
 * same subject as the scene or the post (a science Reel never gets the play-area photo just because both are
 * "School life"); the category then only breaks ties. Logos and small images are never used as backgrounds.
 */
async function realPhotoFor(post: ContentPost, scene: string, skipIds: string[] = [], about = ""): Promise<Background | null> {
  const label = CATEGORY_LABEL[post.category].toLowerCase();
  const rows = await prisma.mediaAsset.findMany({
    where: { origin: { in: ["REAL_SCHOOL_PHOTO", "LICENSED_STOCK"] }, kind: "image", approvedForUse: true, NOT: [{ tags: { has: "auto-stock" } }, { tags: { has: "logo" } }, { id: { in: skipIds } }] },
    include: { _count: { select: { postMedia: true } } },
    orderBy: { createdAt: "desc" }, take: 200,
  });
  const sceneKeys = topicKeys(scene);
  const postKeys = topicKeys(`${post.title} ${about}`);
  const affinity = CATEGORY_AFFINITY[post.category] ?? [];
  const scored = rows
    .filter((m) => (!m.containsIdentifiableStudents || m.consentDocumented) && Math.max(m.width ?? 0, m.height ?? 0) >= 1000 && !/logo/i.test(m.title ?? ""))
    .map((m) => {
      const text = [...m.tags, m.title ?? ""].join(" ").toLowerCase();
      const keys = [...topicKeys(text)];
      const inScene = keys.filter((k) => sceneKeys.has(k)).length;
      const inPost = keys.filter((k) => postKeys.has(k)).length;
      if (!inScene && !inPost) return { m, score: 0 };
      let score = inScene * 4 + inPost * 2;
      if (m.tags.some((t) => t.toLowerCase() === label || t.toLowerCase() === post.category.toLowerCase())) score += 1;
      if (affinity.some((a) => text.includes(a))) score += 1;
      return { m, score };
    })
    .filter((x) => x.score > 0)
    // Best match first, then the least used, so the same photo isn't on every post.
    .sort((a, b) => b.score - a.score || a.m._count.postMedia - b.m._count.postMedia);
  const best = scored[0]?.m;
  if (!best) return null;
  return { data: await readMedia(best), asset: best, note: best.origin === "LICENSED_STOCK" ? STOCK_NOTE : undefined };
}

/**
 * Background for a photo template, in this order:
 * 1. the school's own approved photos (real photos always come first);
 * 2./3. licensed stock photo (Indian context only) and AI image, in the order chosen in Settings (visualSource);
 * 4. the free built-in brand illustration.
 */
async function backgroundFor(post: ContentPost, scene: string, size: { width: number; height: number }, seed: number, brand: Brand, exclude?: string[], skipReal?: string[], about = ""): Promise<Background> {
  const label = CATEGORY_LABEL[post.category].toLowerCase();
  const real = await realPhotoFor(post, scene, skipReal, about);
  if (real) return real;

  const layout = size.height >= 1900 ? "story" : size.height === size.width ? "square" : "portrait";
  const brief = artDirection({ scene, category: post.category, layout, seed, brandPrimary: brand.primary, brandSecondary: brand.secondary });
  const settings = await getSettings();
  const ex = exclude ?? (await usedStockIds());
  const order = settings.visualSource === "ai_first" ? ["ai", "stock"] : ["stock", "ai"];
  for (const src of order) {
    const bg = src === "stock" ? await stockPhoto(post, brief.stockQueries, size, seed, ex) : await aiImage(post, brief.prompt, brief.negativePrompt, size, seed);
    if (bg) return bg;
  }
  const data = await renderIllustration({ width: size.width, height: size.height, brand, seed, theme: `${label} ${scene}` });
  const asset = await saveMedia({ data, mimeType: "image/png", origin: "RENDERED_CREATIVE", title: `Brand illustration: ${post.title}`.slice(0, 200), description: "Brand illustration rendered locally.", tags: [label, post.category.toLowerCase(), "illustrative"], aiProvider: "local_render", aiModel: "brand-illustration-v1" });
  return { data, asset };
}

/** A licensed stock video clip for one Reel scene, or null if none is available. */
async function stockClip(post: ContentPost, scene: string, minDurationSec: number, seed: number, exclude: string[]): Promise<{ data: Buffer; asset: MediaAsset } | null> {
  const brief = artDirection({ scene, category: post.category, layout: "story", seed });
  for (const query of brief.stockQueries.slice(0, 3)) {
    try {
      const r = await ai.stock({ purpose: `stock-video:${post.category}`, query, kind: "video", orientation: "portrait", minDurationSec, exclude, seed, indianOnly: true });
      exclude.push(r.externalId);
      const asset = await saveMedia({
        data: r.data, mimeType: r.mimeType.startsWith("video/") ? r.mimeType : "video/mp4", origin: "LICENSED_STOCK",
        title: `Stock clip: ${query}`.slice(0, 200), durationSec: r.durationSec, width: r.width, height: r.height,
        description: "Licensed stock footage used as representative video. It does not show this school's students, staff or events.",
        licenseInfo: stockLicence(r), aiProvider: r.provider, aiPrompt: query,
        tags: [CATEGORY_LABEL[post.category].toLowerCase(), post.category.toLowerCase(), "representative", "auto-stock", `stock:${r.externalId}`],
      });
      return { data: r.data, asset };
    } catch (err) {
      if (err instanceof AiUnavailableError && !/No unused|No .*(photo|video)/i.test(err.message)) return null;
    }
  }
  return null;
}

async function audioDuration(audio: Buffer): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), "vo-"));
  try {
    const f = path.join(dir, "a.bin");
    await writeFile(f, audio);
    return await probeDuration(f);
  } catch {
    return 0;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function attach(postId: string, mediaId: string, role: string, position = 0) {
  await prisma.postMedia.upsert({
    where: { postId_mediaId_role: { postId, mediaId, role } },
    create: { postId, mediaId, role, position },
    update: { position },
  });
}

async function renderAndSave(post: ContentPost, template: TemplateName, size: { width: number; height: number }, data: Parameters<typeof renderCreative>[0]["data"], background: Buffer | undefined, brand: Awaited<ReturnType<typeof loadBrandContext>>, seed: number) {
  const jpg = await renderCreative({ template, size, data, background, brand, seed });
  return saveMedia({ data: jpg, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `${post.title} (${template})`.slice(0, 200), tags: [post.category.toLowerCase(), "final", ...(data.look ? [`look:${data.look.layout}`] : [])] });
}

/** Layouts used by the most recent posts, newest first, so the next post can look different. */
async function recentLayouts(excludePostId: string, n = 3): Promise<string[]> {
  const rows = await prisma.mediaAsset.findMany({
    where: { tags: { hasSome: PHOTO_LAYOUTS.map((l) => `look:${l}`) }, NOT: { postMedia: { some: { postId: excludePostId } } } },
    select: { tags: true }, orderBy: { createdAt: "desc" }, take: 30,
  });
  const out: string[] = [];
  for (const r of rows) {
    const l = r.tags.find((t) => t.startsWith("look:"))?.slice(5);
    if (l && !out.includes(l)) out.push(l);
    if (out.length >= n) break;
  }
  return out;
}

export async function buildCreatives(post: ContentPost, copy: Copy): Promise<MediaAsset[]> {
  const brand = await loadBrandContext();
  const seed = parseInt(sha256(post.id).slice(0, 8), 16);
  const label = CATEGORY_LABEL[post.category];
  const finals: MediaAsset[] = [];
  // A fresh design on every (re)generation: different layout from the last few posts, and a different look
  // when the same post is regenerated.
  const look: Look = pickLook(seed + (await prisma.contentVersion.count({ where: { postId: post.id } })) * 7919, await recentLayouts(post.id), (await getDesignBrief().catch(() => null))?.preferredLayouts);
  await prisma.postMedia.deleteMany({ where: { postId: post.id } });

  const template = copy.template as TemplateName;
  const camp = post.admissionCampaignId
    ? await prisma.admissionCampaign.findUnique({ where: { id: post.admissionCampaignId }, include: { classes: true } })
    : null;
  const baseData = {
    headline: copy.overlayHeadline, subtext: copy.overlaySubtext || undefined, cta: copy.cta, label: post.occasion ? undefined : label,
    bullets: copy.bullets, attribution: copy.attribution || undefined, look,
    academicYear: camp?.approved ? camp.academicYear : undefined,
    classes: camp?.approved ? camp.classes.filter((c) => c.seatsStatus !== "closed").map((c) => c.className) : undefined,
  };

  if (post.format === "IMAGE" || post.format === "STORY") {
    const size = post.format === "STORY" ? SIZES.story : SIZES.portrait;
    const tpl: TemplateName = post.format === "STORY" ? (template === "tip_card" || template === "quote" ? "story" : "story") : template;
    const usesBg = !["tip_card", "quote"].includes(tpl);
    const bg = usesBg ? await backgroundFor(post, copy.visualPrompt, size, seed, brand, undefined, undefined, `${copy.title} ${copy.overlayHeadline}`) : null;
    if (bg) await attach(post.id, bg.asset.id, "background");
    const final = await renderAndSave(post, tpl, size, { ...baseData, imageNote: bg?.note }, bg?.data, brand, seed);
    await attach(post.id, final.id, "final", 0);
    finals.push(final);
  } else if (post.format === "CAROUSEL") {
    const slides = copy.slides.length >= 3 ? copy.slides.slice(0, 8) : [{ headline: copy.overlayHeadline, body: copy.overlaySubtext }, ...copy.bullets.map((b) => ({ headline: b, body: "" })), { headline: copy.cta, body: "" }];
    const bg = await backgroundFor(post, copy.visualPrompt, SIZES.portrait, seed, brand, undefined, undefined, `${copy.title} ${slides[0]?.headline ?? ""}`);
    await attach(post.id, bg.asset.id, "background");
    const total = slides.length;
    for (let i = 0; i < total; i++) {
      const s = slides[i];
      const tpl: TemplateName = i === 0 ? "carousel_cover" : i === total - 1 ? "carousel_end" : "carousel_content";
      const final = await renderAndSave(post, tpl, SIZES.portrait,
        { headline: s.headline, subtext: s.body || undefined, cta: i === total - 1 ? copy.cta : undefined, label: i === 0 ? label : undefined, swipeHint: i === 0, slideNumber: i, slideTotal: total - 1, imageNote: i === 0 ? bg.note : undefined, look },
        i === 0 ? bg.data : undefined, brand, seed + i);
      await attach(post.id, final.id, "final", i);
      finals.push(final);
    }
  } else if (post.format === "REEL") {
    const scenes = copy.scenes.length ? copy.scenes.slice(0, 8) : [{ headline: copy.overlayHeadline, subtext: copy.overlaySubtext, visualPrompt: copy.visualPrompt, durationSec: 4 }, { headline: copy.cta, subtext: brand.schoolName, visualPrompt: copy.visualPrompt, durationSec: 4 }];

    // Voiceover first, so scene lengths can follow the narration.
    const script = copy.voiceoverScript || scenes.map((s) => s.headline.replace(/[.!?]*$/, ".")).join(" ");
    let audio: Buffer | undefined;
    try {
      const v = await ai.voice({ purpose: "voiceover", text: script, language: (post.language as "en" | "hi" | "hinglish") ?? "en" });
      if (v.data.length) {
        audio = v.data;
        const va = await saveMedia({ data: v.data, mimeType: v.mimeType, origin: "AI_GENERATED", title: `Voiceover: ${post.title}`.slice(0, 200), aiProvider: v.provider, aiModel: v.model, aiPrompt: script });
        await attach(post.id, va.id, "voiceover");
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "voiceover unavailable, using silent track");
    }
    let durations = scenes.map((s) => Math.min(6, Math.max(2.5, s.durationSec || 4)));
    if (audio) {
      const need = (await audioDuration(audio)) + 0.8 + 0.5 * (scenes.length - 1);
      const have = durations.reduce((a, b) => a + b, 0);
      if (need > have) durations = durations.map((d) => +(d * Math.min(1.8, need / have)).toFixed(2));
    }

    const exclude = await usedStockIds();
    const clips: ReelClip[] = [];
    let stillBg: Background | null = null;
    const usedReal: string[] = [];
    let anyStock = false, anyAi = false;
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const text = { headline: sc.headline, subtext: sc.subtext || undefined, cta: i === scenes.length - 1 ? copy.cta : undefined, label: i === 0 ? label : undefined, look };
      // Every other scene shows one of the school's own photos when there is a suitable one.
      if (i % 2 === 1) {
        const real = await realPhotoFor(post, sc.visualPrompt || copy.visualPrompt, usedReal, `${sc.headline} ${sc.subtext}`);
        if (real) {
          usedReal.push(real.asset.id);
          await attach(post.id, real.asset.id, "source", i);
          clips.push({ kind: "still", durationSec: durations[i], frame: await renderCreative({ template: "story", size: SIZES.story, data: { ...text, imageNote: real.note }, background: real.data, brand, seed: seed + i }) });
          continue;
        }
      }
      const clip = await stockClip(post, sc.visualPrompt || copy.visualPrompt, durations[i], seed + i, exclude);
      if (clip) {
        anyStock = true;
        await attach(post.id, clip.asset.id, "source", i);
        clips.push({ kind: "video", video: clip.data, durationSec: durations[i], overlay: await renderOverlayPng({ template: "story", size: SIZES.story, data: { ...text, imageNote: i === 0 ? STOCK_NOTE : undefined }, brand, seed: seed + i }) });
        continue;
      }
      // No footage: one still background per two scenes keeps generation cost low; others reuse it with a different move.
      if (i % 2 === 0 || !stillBg) {
        stillBg = await backgroundFor(post, sc.visualPrompt || copy.visualPrompt, SIZES.story, seed + i, brand, exclude, usedReal, `${sc.headline} ${sc.subtext}`);
        if (stillBg.asset.origin === "REAL_SCHOOL_PHOTO") usedReal.push(stillBg.asset.id);
        await attach(post.id, stillBg.asset.id, "source", i);
      }
      if (stillBg.note === AI_NOTE) anyAi = true; else if (stillBg.note) anyStock = true;
      clips.push({ kind: "still", durationSec: durations[i], frame: await renderCreative({ template: "story", size: SIZES.story, data: { ...text, imageNote: stillBg.note }, background: stillBg.data, brand, seed: seed + i }) });
    }
    const reel = await renderClipReel({ clips, audio });
    const video = await saveMedia({
      data: reel.data, mimeType: "video/mp4", origin: "RENDERED_CREATIVE", title: `Reel: ${post.title}`.slice(0, 200), durationSec: reel.durationSec, width: 1080, height: 1920,
      description: anyStock || anyAi ? `Uses ${[anyStock ? "licensed stock footage/photos" : "", anyAi ? "AI-generated images" : ""].filter(Boolean).join(" and ")} as representative visuals.` : undefined,
      tags: [post.category.toLowerCase(), "final", "reel", `look:${look.layout}`],
    });
    await attach(post.id, video.id, "final", 0);
    const cover = await saveMedia({ data: await videoCover(reel.data, 1), mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `Reel cover: ${post.title}`.slice(0, 200) });
    await attach(post.id, cover.id, "cover", 0);
    finals.push(video);
  }
  return finals;
}

const FORMAT_WORD: Record<string, string> = { IMAGE: "Image post", CAROUSEL: "Carousel", REEL: "Reel", STORY: "Story" };

export function contentHashOf(captionFb: string | null, captionIg: string | null, headline: string | null): string {
  const n = (s: string | null) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return sha256(`${n(captionFb)}|${n(captionIg)}|${n(headline)}`);
}

/**
 * Full generation pipeline for one post: copy → hashtags → creatives → duplicate check → safety → status.
 */
/** Generates a post as the organization that owns it (background jobs carry only the post id). */
export async function generatePost(postId: string, opts: { userId?: string; regenerate?: boolean } = {}): Promise<ContentPost> {
  const owner = await prismaBase.contentPost.findUnique({ where: { id: postId }, select: { organizationId: true } });
  const orgId = owner?.organizationId ?? DEFAULT_ORG_ID;
  if (hasOrgContext() && currentOrgId() === orgId) return generatePostInOrg(postId, opts);
  return withOrg(orgId, () => generatePostInOrg(postId, opts));
}

async function generatePostInOrg(postId: string, opts: { userId?: string; regenerate?: boolean }): Promise<ContentPost> {
  const post0 = await prisma.contentPost.findUniqueOrThrow({ where: { id: postId }, include: { slot: true } });
  const settings = await getSettings();
  const job = await prisma.generationJob.create({ data: { type: "post", postId, status: "RUNNING", startedAt: new Date(), attempts: post0.generationAttempts + 1 } });
  await prisma.contentPost.update({ where: { id: postId }, data: { status: "GENERATING", generationAttempts: { increment: 1 } } });

  try {
    const language = (post0.language as "en" | "hi" | "hinglish") || pickLanguage(post0.id, settings.defaultLanguageMix);
    const occasionCampaign = post0.campaignId ? await prisma.campaign.findUnique({ where: { id: post0.campaignId } }) : null;
    const admissionCampaign = post0.admissionCampaignId ? await prisma.admissionCampaign.findUnique({ where: { id: post0.admissionCampaignId }, include: { classes: true } }) : null;

    let copy = await generateCopy({
      category: post0.category, format: post0.format, language,
      theme: post0.slot?.theme ?? occasionCampaign?.description, occasion: post0.occasion,
      occasionName: occasionCampaign?.kind === "festival" ? occasionCampaign.name : null,
      brief: post0.brief, admissionCampaign, seed: `${post0.id}:${post0.generationAttempts}`, scheduledAt: post0.scheduledAt,
    });

    // Duplicate-content guard: regenerate once if an identical caption was used in the last 120 days.
    let hash = contentHashOf(copy.captionFacebook, copy.captionInstagram, copy.overlayHeadline);
    const dup = await prisma.contentPost.findFirst({ where: { contentHash: hash, id: { not: postId }, createdAt: { gte: new Date(Date.now() - 120 * 86400_000) } } });
    if (dup) {
      copy = await generateCopy({ category: post0.category, format: post0.format, language, theme: post0.slot?.theme, occasion: post0.occasion, brief: `${post0.brief ?? ""} Use a completely different angle from: "${copy.hook}"`.trim(), admissionCampaign, seed: `${post0.id}:dup:${Date.now()}`, scheduledAt: post0.scheduledAt });
      hash = contentHashOf(copy.captionFacebook, copy.captionInstagram, copy.overlayHeadline);
    }

    const platforms = post0.platforms as Platform[];
    const igTags = await selectHashtags({ category: post0.category, platform: "INSTAGRAM", max: settings.maxHashtags.INSTAGRAM, extra: copy.hashtagIdeas, seed: post0.id, occasion: occasionCampaign?.kind === "festival" ? occasionCampaign.name : null });

    let post = await prisma.contentPost.update({
      where: { id: postId },
      data: {
        title: copy.title.slice(0, 200), language, hook: copy.hook, captionFacebook: copy.captionFacebook, captionInstagram: copy.captionInstagram,
        cta: copy.cta, overlayHeadline: copy.overlayHeadline, overlaySubtext: copy.overlaySubtext, hashtags: igTags, contentHash: hash,
        aiMeta: { provider: copy.provider, model: copy.model, costUsd: copy.costUsd, topicKey: copy.topicKey, template: copy.template, visualPrompt: copy.visualPrompt, slides: copy.slides, scenes: copy.scenes, voiceoverScript: copy.voiceoverScript, attribution: copy.attribution },
      },
    });

    const finals = await buildCreatives(post, copy);
    const mediaRows = await prisma.postMedia.findMany({ where: { postId }, include: { media: true } });
    const safety = await checkPost(post, mediaRows.map((m) => m.media), { llm: copy.provider !== "template" });

    const needsApproval =
      settings.operatingMode === "approval" ||
      safety.status !== "passed" ||
      (settings.requireApprovalForAdmissions && post.category === "ADMISSIONS") ||
      !post.scheduledAt;
    post = await prisma.contentPost.update({
      where: { id: postId },
      data: {
        safetyStatus: safety.status, safetyNotes: safety as object,
        status: needsApproval ? "PENDING_APPROVAL" : "APPROVED",
        autonomous: !needsApproval,
        version: { increment: 1 },
      },
    });
    await snapshotVersion(post.id, "ai", opts.regenerate ? "regenerated" : "generated", opts.userId);
    await recordHashtagUse(igTags);
    if (!needsApproval) post = await schedulePublishing(post.id);
    else if (!(await notifyDayIfReady(post.id))) {
      // Single-post alert (the day's bundle already went out, e.g. after Regenerate) (and in-app notification): tapping it opens the approval screen at this post.
      const thumb = mediaRows.find((m) => m.role === "cover") ?? mediaRows.find((m) => m.role === "final" && m.media.mimeType.startsWith("image/"));
      const when = post.scheduledAt ? ` · goes out ${toIst(post.scheduledAt).toFormat("ccc d LLL, h:mm a")}` : "";
      const flagged = safety.status !== "passed";
      await notify({
        event: "approval_needed", severity: flagged ? "warning" : "info",
        title: flagged ? `Check before approving: ${post.title}` : `Ready to approve: ${post.title}`,
        body: flagged ? `Safety check ${safety.status}: ${safety.issues.map((i) => i.message).join(" ")}` : `${FORMAT_WORD[post.format] ?? "Post"}${when}. Tap to see it and approve.`,
        data: { postId, url: `/m?post=${postId}`, image: thumb ? publicUrl(thumb.media) : undefined },
        dedupeKey: `ready:${postId}:${post.version}`,
      });
    }
    await prisma.generationJob.update({ where: { id: job.id }, data: { status: "SUCCEEDED", finishedAt: new Date(), provider: copy.provider, model: copy.model, costUsd: copy.costUsd, output: { finals: finals.map((f) => f.id), safety: safety.status } } });
    void platforms;
    return post;
  } catch (err) {
    const message = err instanceof AiUnavailableError ? err.message : (err as Error).message;
    logger.error({ err, postId }, "post generation failed");
    await prisma.generationJob.update({ where: { id: job.id }, data: { status: "FAILED", finishedAt: new Date(), error: message.slice(0, 2000) } });
    const p = await prisma.contentPost.update({ where: { id: postId }, data: { status: "FAILED", safetyNotes: { error: message } } });
    await notify({ event: "ai_failure", severity: "warning", title: `Content generation failed: ${p.title}`, body: `${message}\nThe system will retry with fallback providers.`, data: { postId }, dedupeKey: `genfail:${postId}:${p.generationAttempts}` });
    await audit({ actor: "ai", action: "post.generation_failed", entityType: "post", entityId: postId, details: { message } });
    throw err;
  }
}

export { renderIllustration };
