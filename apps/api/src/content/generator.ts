import { ai } from "../ai/router.js";
import { AiUnavailableError } from "../ai/types.js";
import { loadBrandContext, renderCreative } from "../creative/compose.js";
import { renderIllustration } from "../creative/illustration.js";
import { renderReel, videoCover } from "../creative/reel.js";
import { SIZES, type TemplateName } from "../creative/templates.js";
import { prisma } from "../lib/db.js";
import { sha256 } from "../lib/crypto.js";
import { logger } from "../lib/logger.js";
import { getSettings } from "../lib/settings.js";
import { readMedia, saveMedia } from "../lib/storage.js";
import { audit } from "../lib/audit.js";
import { notify } from "../notify/index.js";
import type { ContentPost, MediaAsset, Platform } from "../generated/prisma/client.js";
import { generateCopy, type Copy } from "./captions.js";
import { recordHashtagUse, selectHashtags } from "./hashtags.js";
import { checkPost } from "./safety.js";
import { CATEGORY_LABEL } from "./topics.js";
import { schedulePublishing } from "../scheduler/schedule.js";
import { snapshotVersion } from "./versions.js";

const IMAGE_STYLE = "Photorealistic, natural daylight, culturally appropriate Indian school setting in Bihar, children in neat school uniforms, respectful and safe, warm and optimistic mood, high detail. Absolutely no text, letters, numbers, logos or watermarks.";

function pickLanguage(seed: string, mix: { en: number; hi: number; hinglish: number }): "en" | "hi" | "hinglish" {
  let h = 0;
  for (const c of seed) h = (h * 33 + c.charCodeAt(0)) >>> 0;
  const r = h % 100;
  if (r < mix.en) return "en";
  if (r < mix.en + mix.hinglish) return "hinglish";
  return "hi";
}

/** Prefer an approved real school photo whose tags match; otherwise generate an illustrative AI image. */
async function backgroundFor(post: ContentPost, prompt: string, size: { width: number; height: number }, seed: number): Promise<{ data: Buffer; asset: MediaAsset }> {
  const label = CATEGORY_LABEL[post.category].toLowerCase();
  const real = await prisma.mediaAsset.findMany({
    where: { origin: { in: ["REAL_SCHOOL_PHOTO", "LICENSED_STOCK"] }, kind: "image", approvedForUse: true, OR: [{ tags: { has: label } }, { tags: { has: post.category.toLowerCase() } }] },
    include: { _count: { select: { postMedia: true } } },
    take: 30,
  });
  const usable = real.filter((m) => !m.containsIdentifiableStudents || m.consentDocumented).sort((a, b) => a._count.postMedia - b._count.postMedia);
  if (usable.length) return { data: await readMedia(usable[0]), asset: usable[0] };

  const fullPrompt = `${prompt}. ${IMAGE_STYLE}`;
  const img = await ai.image({ purpose: `image:${post.category}`, prompt: fullPrompt, width: size.width, height: size.height, seed });
  const origin = img.provider === "local_render" ? "RENDERED_CREATIVE" : "AI_GENERATED";
  const asset = await saveMedia({
    data: img.data, mimeType: img.mimeType, origin,
    title: `${origin === "AI_GENERATED" ? "AI illustration" : "Brand illustration"}: ${post.title}`.slice(0, 200),
    description: origin === "AI_GENERATED" ? "AI-generated illustrative image — not a real photograph of PM Modern Academy students, staff or events." : "Brand illustration rendered locally.",
    tags: [label, post.category.toLowerCase(), "illustrative"], aiProvider: img.provider, aiModel: img.model, aiPrompt: fullPrompt,
  });
  return { data: img.data, asset };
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
  return saveMedia({ data: jpg, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `${post.title} (${template})`.slice(0, 200), tags: [post.category.toLowerCase(), "final"] });
}

export async function buildCreatives(post: ContentPost, copy: Copy): Promise<MediaAsset[]> {
  const brand = await loadBrandContext();
  const seed = parseInt(sha256(post.id).slice(0, 8), 16);
  const label = CATEGORY_LABEL[post.category];
  const finals: MediaAsset[] = [];
  await prisma.postMedia.deleteMany({ where: { postId: post.id } });

  const template = copy.template as TemplateName;
  const camp = post.admissionCampaignId
    ? await prisma.admissionCampaign.findUnique({ where: { id: post.admissionCampaignId }, include: { classes: true } })
    : null;
  const baseData = {
    headline: copy.overlayHeadline, subtext: copy.overlaySubtext || undefined, cta: copy.cta, label: post.occasion ? undefined : label,
    bullets: copy.bullets, attribution: copy.attribution || undefined,
    academicYear: camp?.approved ? camp.academicYear : undefined,
    classes: camp?.approved ? camp.classes.filter((c) => c.seatsStatus !== "closed").map((c) => c.className) : undefined,
  };

  if (post.format === "IMAGE" || post.format === "STORY") {
    const size = post.format === "STORY" ? SIZES.story : SIZES.portrait;
    const tpl: TemplateName = post.format === "STORY" ? (template === "tip_card" || template === "quote" ? "story" : "story") : template;
    const usesBg = !["tip_card", "quote"].includes(tpl);
    const bg = usesBg ? await backgroundFor(post, copy.visualPrompt, size, seed) : null;
    if (bg) await attach(post.id, bg.asset.id, "background");
    const final = await renderAndSave(post, tpl, size, baseData, bg?.data, brand, seed);
    await attach(post.id, final.id, "final", 0);
    finals.push(final);
  } else if (post.format === "CAROUSEL") {
    const slides = copy.slides.length >= 3 ? copy.slides.slice(0, 8) : [{ headline: copy.overlayHeadline, body: copy.overlaySubtext }, ...copy.bullets.map((b) => ({ headline: b, body: "" })), { headline: copy.cta, body: "" }];
    const bg = await backgroundFor(post, copy.visualPrompt, SIZES.portrait, seed);
    await attach(post.id, bg.asset.id, "background");
    const total = slides.length;
    for (let i = 0; i < total; i++) {
      const s = slides[i];
      const tpl: TemplateName = i === 0 ? "carousel_cover" : i === total - 1 ? "carousel_end" : "carousel_content";
      const final = await renderAndSave(post, tpl, SIZES.portrait,
        { headline: s.headline, subtext: s.body || undefined, cta: i === total - 1 ? copy.cta : undefined, label: i === 0 ? label : undefined, swipeHint: i === 0, slideNumber: i, slideTotal: total - 1 },
        i === 0 ? bg.data : undefined, brand, seed + i);
      await attach(post.id, final.id, "final", i);
      finals.push(final);
    }
  } else if (post.format === "REEL") {
    const scenes = copy.scenes.length ? copy.scenes.slice(0, 6) : [{ headline: copy.overlayHeadline, subtext: copy.overlaySubtext, visualPrompt: copy.visualPrompt, durationSec: 4 }, { headline: copy.cta, subtext: brand.schoolName, visualPrompt: copy.visualPrompt, durationSec: 4 }];
    const frames: Buffer[] = [];
    let firstBg: MediaAsset | null = null;
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      // One AI image per two scenes keeps generation cost low; others reuse with a different crop/zoom.
      let bgData: Buffer;
      if (i % 2 === 0 || !firstBg) {
        const bg = await backgroundFor(post, sc.visualPrompt || copy.visualPrompt, SIZES.story, seed + i);
        await attach(post.id, bg.asset.id, "source", i);
        bgData = bg.data;
        firstBg ??= bg.asset;
      } else {
        bgData = await readMedia(firstBg);
      }
      frames.push(await renderCreative({ template: "story", size: SIZES.story, data: { headline: sc.headline, subtext: sc.subtext || undefined, cta: i === scenes.length - 1 ? copy.cta : undefined, label: i === 0 ? label : undefined }, background: bgData, brand, seed: seed + i }));
    }
    let audio: Buffer | undefined;
    if (copy.voiceoverScript) {
      try {
        const v = await ai.voice({ purpose: "voiceover", text: copy.voiceoverScript, language: (post.language as "en" | "hi" | "hinglish") ?? "en" });
        if (v.data.length) {
          audio = v.data;
          const va = await saveMedia({ data: v.data, mimeType: v.mimeType, origin: "AI_GENERATED", title: `Voiceover: ${post.title}`, aiProvider: v.provider, aiModel: v.model, aiPrompt: copy.voiceoverScript });
          await attach(post.id, va.id, "voiceover");
        }
      } catch (err) {
        logger.warn({ err: (err as Error).message }, "voiceover unavailable, using silent track");
      }
    }
    const reel = await renderReel({ frames, durations: scenes.map((s) => Math.min(6, Math.max(2.5, s.durationSec || 4))), audio });
    const video = await saveMedia({ data: reel.data, mimeType: "video/mp4", origin: "RENDERED_CREATIVE", title: `Reel: ${post.title}`.slice(0, 200), durationSec: reel.durationSec, width: 1080, height: 1920, tags: [post.category.toLowerCase(), "final", "reel"] });
    await attach(post.id, video.id, "final", 0);
    const cover = await saveMedia({ data: await videoCover(reel.data, 1), mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `Reel cover: ${post.title}`.slice(0, 200) });
    await attach(post.id, cover.id, "cover", 0);
    finals.push(video);
  }
  return finals;
}

export function contentHashOf(captionFb: string | null, captionIg: string | null, headline: string | null): string {
  const n = (s: string | null) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return sha256(`${n(captionFb)}|${n(captionIg)}|${n(headline)}`);
}

/**
 * Full generation pipeline for one post: copy → hashtags → creatives → duplicate check → safety → status.
 */
export async function generatePost(postId: string, opts: { userId?: string; regenerate?: boolean } = {}): Promise<ContentPost> {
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
    else if (settings.operatingMode === "autonomous" && safety.status !== "passed") {
      await notify({ event: "approval_needed", severity: "warning", title: `Post needs review: ${post.title}`, body: `The safety policy ${safety.status} this post: ${safety.issues.map((i) => i.message).join(" ")}`, data: { postId } });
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
