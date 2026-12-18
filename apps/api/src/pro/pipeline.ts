import type { MediaAsset, ProJob, ProTask } from "../generated/prisma/client.js";
import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId, withOrg } from "../lib/tenant.js";
import { logger } from "../lib/logger.js";
import { notify } from "../notify/index.js";
import { audit } from "../lib/audit.js";
import { getSettings } from "../lib/settings.js";
import { publicUrl, readMedia, saveMedia } from "../lib/storage.js";
import { istNow } from "../lib/time.js";
import { enqueueSystem } from "../jobs/queues.js";
import { loadBrandContext } from "../creative/compose.js";
import { checkPost } from "../content/safety.js";
import { snapshotVersion } from "../content/versions.js";
import { notifyDayIfReady } from "../content/approvalDay.js";
import { schedulePublishing } from "../scheduler/schedule.js";
import { buildProductionSpec, type ProductionSpec } from "./promptArchitect.js";
import { estimateCost, getProSettings, isReel, proStatus, type ProFormat, type ProSettings } from "./config.js";
import { falKey, falResult, falStatus, falSubmit, resultUrl } from "./fal.js";
import { synthesizeVoiceover, type WordTime } from "./voice.js";
import { assembleReel, buildAss, renderCard, type ReelPart } from "./assembler.js";
import { validateForMeta } from "./validator.js";
import { avatarInput, clipSeconds, imageInput, imageToVideoInput, textToVideoInput } from "./models.js";
import { CAMPUS_MODEL, campusPhotoFor, sceneNeedsCampus, verticalCopy } from "./campus.js";

/**
 * Pro pipeline, one stage per worker run so nothing blocks for long:
 *   prompt → voice (Reels) → media (fal.ai tasks, finished by webhook or poller) → render → ready (post in Approval Queue).
 */

type Stage = "prompt" | "voice" | "media" | "render" | "ready" | "failed";
interface VoiceInfo { mediaId: string; words: WordTime[]; durationSec: number; timing: string }

async function setStage(jobId: string, stage: Stage, data: Record<string, unknown> = {}) {
  return prisma.proJob.update({ where: { id: jobId }, data: { stage, ...data } });
}

export async function failJob(jobId: string, message: string) {
  const job = await prisma.proJob.update({ where: { id: jobId }, data: { stage: "failed", status: "failed", error: message.slice(0, 1000) } });
  // A planned calendar post that could not be made is skipped (never left as a draft holding up the day's approvals).
  if (job.postId) await prisma.contentPost.updateMany({ where: { id: job.postId, status: { in: ["DRAFT", "GENERATING"] } }, data: { status: "CANCELLED", safetyNotes: { error: `Pro: ${message}`.slice(0, 1000) } } });
  await notify({ event: "ai_failure", severity: "warning", title: `Pro Studio: "${job.idea.slice(0, 60)}" failed`, body: message, data: { url: `/pro/jobs?job=${jobId}` }, dedupeKey: `profail:${jobId}` });
}

const spec = (job: ProJob) => job.spec as unknown as ProductionSpec;
const prompts = (s: ProductionSpec) => s.scenes.map((x) => x.visual_prompt);

/** Runs the job's current stage. Called by the worker (task pro_step) and again whenever fal.ai results are in. */
export async function runProStep(jobId: string): Promise<{ stage: string }> {
  const job = await prisma.proJob.findUnique({ where: { id: jobId } });
  if (!job || job.status !== "running") return { stage: job?.stage ?? "missing" };
  const format = job.format as ProFormat;
  const pro = await getProSettings();
  // Pro follows the licence: when the subscription (or the organization's paid period) ends, unfinished jobs stop.
  const plan = await proStatus();
  if (!plan.active) {
    await failJob(jobId, plan.reason === "pro_ended" ? "The Pro subscription ended before this job finished." : "Pro is not active for this organization.");
    return { stage: "failed" };
  }
  try {
    switch (job.stage as Stage) {
      case "prompt": {
        // A monthly-plan item was approved with its expected output: make exactly that.
        if (job.spec && job.createdBy === "auto") {
          await setStage(jobId, isReel(format) ? "voice" : "media");
          return runProStep(jobId);
        }
        const s = await buildProductionSpec({ idea: job.idea, format, tone: job.tone ?? undefined, language: job.language as "en", channels: job.channels as ("FACEBOOK" | "INSTAGRAM")[] });
        const seconds = s.scenes.reduce((a, x) => a + x.duration_sec, 0);
        await setStage(jobId, isReel(format) ? "voice" : "media", { spec: s as object, estimateUsd: estimateCost(format, pro.prices, { scenes: s.scenes.length, slides: s.scenes.length, seconds, models: pro.models }) });
        return runProStep(jobId);
      }
      case "voice": {
        const s = spec(job);
        const v = await synthesizeVoiceover(s.voiceover_script, job.language as "en", pro);
        let info: VoiceInfo | null = null;
        if (v.audio.length) {
          const asset = await saveMedia({ data: v.audio, mimeType: v.mimeType, origin: "AI_GENERATED", title: `Voiceover: ${s.title}`.slice(0, 200), tags: ["pro", "voice"], aiProvider: v.provider, aiPrompt: s.voiceover_script, durationSec: v.durationSec, description: "AI voiceover" });
          info = { mediaId: asset.id, words: v.words, durationSec: v.durationSec, timing: v.timing };
        } else if (format === "avatar_reel") throw new Error("Avatar Reels need a voice: set up Azure Speech (or another voice provider) in Settings → AI providers.");
        await setStage(jobId, "media", { voice: (info ?? {}) as object });
        return runProStep(jobId);
      }
      case "media": {
        const tasks = await prisma.proTask.findMany({ where: { jobId } });
        if (!tasks.length) await createTasks(job, pro);
        await submitPending(jobId);
        await advanceIfDone(jobId);
        return { stage: (await prisma.proJob.findUnique({ where: { id: jobId } }))!.stage };
      }
      case "render": {
        await render(job, pro);
        return { stage: "ready" };
      }
      default:
        return { stage: job.stage };
    }
  } catch (err) {
    logger.error({ jobId, err: (err as Error).message }, "pro step failed");
    await failJob(jobId, (err as Error).message);
    return { stage: "failed" };
  }
}

// ── fal.ai tasks ──

const IMAGE_9x16 = { width: 1080, height: 1920 };
const IMAGE_4x5 = { width: 1080, height: 1350 };

async function createTasks(job: ProJob, pro: ProSettings) {
  const s = spec(job);
  const format = job.format as ProFormat;
  const rows: { kind: string; sceneIndex: number; model: string; input: object; state?: string; mediaId?: string }[] = [];
  const neg = s.negative_prompt;
  const usedCampus: string[] = [];
  /** The school's own photo for a scene about the school itself (building, classrooms, labs, grounds), if one matches. */
  const campusFor = async (i: number) => {
    if (!pro.campusPhotos) return null;
    const sc = s.scenes[i];
    const text = `${sc.visual_prompt} ${sc.narration_text} ${sc.slide_headline} ${sc.slide_subtext}`;
    if (!sceneNeedsCampus(`${sc.narration_text} ${sc.slide_headline} ${sc.slide_subtext} ${sc.visual_prompt.split(".")[0]}`)) return null;
    const photo = await campusPhotoFor(text, usedCampus);
    if (photo) usedCampus.push(photo.id);
    return photo;
  };
  const stills = async (size: { width: number; height: number }) => {
    for (const [i, p] of prompts(s).entries()) {
      const photo = await campusFor(i);
      if (photo) rows.push({ kind: "image", sceneIndex: i, model: CAMPUS_MODEL, input: { campusPhoto: photo.id }, state: "done", mediaId: photo.id });
      else rows.push({ kind: "image", sceneIndex: i, model: pro.models.image, input: imageInput(pro.models.image, p, size) });
    }
  };
  switch (format) {
    case "photo_post":
    case "carousel":
      await stills(IMAGE_4x5);
      break;
    case "photo_carousel_reel":
      await stills(IMAGE_9x16);
      break;
    case "cinematic_reel":
      for (const [i, p] of prompts(s).entries()) {
        const photo = await campusFor(i);
        if (photo) {
          // A real place at the school: animate the school's own photo with a slow camera move instead of inventing it.
          const frame = await verticalCopy(photo);
          const motion = `${s.scenes[i].motion || "slow cinematic dolly-in"}. Steady, smooth camera move over this real school photograph; keep the buildings, rooms and signs exactly as they are; add no new people and no text.`;
          rows.push({ kind: "video", sceneIndex: i, model: pro.models.imageToVideo, input: imageToVideoInput(pro.models.imageToVideo, motion, publicUrl(frame), neg) });
        } else rows.push({ kind: "video", sceneIndex: i, model: pro.models.cinematic, input: textToVideoInput(pro.models.cinematic, p, neg) });
      }
      break;
    case "animated_reel":
      // Keyframes first; their image-to-video tasks are created when they finish, so motion follows the exact art.
      prompts(s).forEach((p, i) => rows.push({ kind: "keyframe", sceneIndex: i, model: pro.models.image, input: imageInput(pro.models.image, p, IMAGE_9x16) }));
      break;
    case "avatar_reel": {
      if (!pro.presenterMediaId || !pro.presenterConsent) throw new Error("Avatar Reels need a presenter portrait with written consent: Pro settings → Presenter.");
      const portrait = await prisma.mediaAsset.findUnique({ where: { id: pro.presenterMediaId } });
      const voice = job.voice as unknown as VoiceInfo | null;
      const audio = voice?.mediaId ? await prisma.mediaAsset.findUnique({ where: { id: voice.mediaId } }) : null;
      if (!portrait || !audio) throw new Error("Presenter portrait or voiceover missing");
      rows.push({ kind: "avatar", sceneIndex: 0, model: pro.models.avatar, input: avatarInput(pro.models.avatar, publicUrl(portrait), publicUrl(audio), voice?.durationSec ?? 0) });
      break;
    }
  }
  for (const r of rows) await prisma.proTask.create({ data: { jobId: job.id, ...r, ...(r.state === "done" ? { finishedAt: new Date() } : {}) } });
}

/** Estimated USD for one finished task, from Pro settings prices. */
function taskCost(t: Pick<ProTask, "kind" | "model">, pro: ProSettings, seconds = 5): number {
  if (t.model === CAMPUS_MODEL) return 0;
  if (t.kind === "image" || t.kind === "keyframe") return pro.prices.imageEach;
  if (t.kind === "avatar") return seconds * pro.prices.avatarPerSec;
  // A cinematic shot made from a campus photo runs on the picture-to-video model, so it costs that model's price.
  const i2v = t.kind === "i2v" || t.model === pro.models.imageToVideo;
  return seconds * (i2v ? pro.prices.imageToVideoPerSec : pro.prices.cinematicPerSec);
}

async function monthSpend(providerId: string): Promise<number> {
  const r = await prisma.aiUsage.aggregate({ where: { providerId, success: true, createdAt: { gte: istNow().startOf("month").toJSDate() } }, _sum: { costUsd: true } });
  return r._sum.costUsd ?? 0;
}

export async function submitPending(jobId: string) {
  const pending = await prisma.proTask.findMany({ where: { jobId, state: "pending" }, orderBy: { sceneIndex: "asc" } });
  if (!pending.length) return;
  const key = await falKey();
  if (!key) throw new Error("Add your fal.ai key in Settings → AI providers (fal.ai images / fal.ai video) and tick “Allow paid usage”.");
  const job = await prisma.proJob.findUniqueOrThrow({ where: { id: jobId } });
  if (key.monthlyCapUsd != null && (await monthSpend(key.providerId)) + job.estimateUsd > key.monthlyCapUsd) {
    throw new Error(`This would go over the fal.ai monthly limit of $${key.monthlyCapUsd}. Raise the limit in Settings → AI providers, or wait for next month.`);
  }
  for (const t of pending) {
    try {
      const r = await falSubmit(key.key, t.model, t.input as Record<string, unknown>);
      await prisma.proTask.update({ where: { id: t.id }, data: { state: "submitted", requestId: r.request_id, statusUrl: r.status_url, responseUrl: r.response_url, submittedAt: new Date(), attempts: { increment: 1 } } });
    } catch (err) {
      const attempts = t.attempts + 1;
      await prisma.proTask.update({ where: { id: t.id }, data: { attempts, error: (err as Error).message.slice(0, 500), state: attempts >= 3 ? "failed" : "pending" } });
      if (attempts >= 3) throw new Error(`fal.ai refused the request: ${(err as Error).message.slice(0, 300)}`);
    }
  }
  await setStage(jobId, "media");
}

/** Saves a finished fal.ai output into the Media Library (fal URLs expire) and records its cost. */
export async function completeTask(taskId: string, payload: unknown, error?: string | null) {
  const task = await prisma.proTask.findUnique({ where: { id: taskId }, include: { job: true } });
  if (!task || task.state === "done") return;
  if (error) {
    await prisma.proTask.update({ where: { id: taskId }, data: { state: "failed", error: error.slice(0, 500), finishedAt: new Date() } });
    await failJob(task.jobId, `fal.ai could not make scene ${task.sceneIndex + 1}: ${error.slice(0, 300)}`);
    return;
  }
  const url = resultUrl(payload);
  if (!url) { await completeTask(taskId, null, "No media in the result"); return; }
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download from fal.ai failed: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  const isVideo = task.kind === "video" || task.kind === "avatar" || /\.mp4|video/i.test(res.headers.get("content-type") ?? url);
  const pro = await getProSettings();
  const s = spec(task.job);
  const asset = await saveMedia({
    data, mimeType: isVideo ? "video/mp4" : (res.headers.get("content-type")?.startsWith("image/") ? res.headers.get("content-type")! : "image/jpeg"), origin: "AI_GENERATED",
    title: `Pro ${task.kind} ${task.sceneIndex + 1}: ${s.title}`.slice(0, 200), tags: ["pro", task.kind, task.job.format],
    description: "AI-generated — not a real photograph or video of the school's students, staff or events.", aiProvider: "fal", aiModel: task.model, aiPrompt: String((task.input as { prompt?: string }).prompt ?? "").slice(0, 4000),
    ...(isVideo ? { width: 1080, height: 1920 } : {}),
  });
  const seconds = task.kind === "avatar" ? ((task.job.voice as unknown as VoiceInfo | null)?.durationSec ?? 20) : clipSeconds(task.model);
  const cost = taskCost(task, pro, seconds);
  await prisma.proTask.update({ where: { id: taskId }, data: { state: "done", resultUrl: url, mediaId: asset.id, costUsd: cost, finishedAt: new Date() } });
  await prisma.proJob.update({ where: { id: task.jobId }, data: { costUsd: { increment: cost } } });
  const key = await falKey();
  await prisma.aiUsage.create({ data: { providerId: key?.providerId, capability: isVideo ? "video" : "image", providerName: "fal", model: task.model, purpose: `pro:${task.job.format}`, costUsd: cost, success: true } });
  await advanceIfDone(task.jobId);
}

/** When every task is done: animated keyframes turn into image-to-video tasks; otherwise the job moves to render. */
async function advanceIfDone(jobId: string) {
  const job = await prisma.proJob.findUniqueOrThrow({ where: { id: jobId }, include: { tasks: true } });
  if (job.status !== "running" || job.stage !== "media" || !job.tasks.length) return;
  if (job.tasks.some((t) => t.state !== "done")) return;
  if (job.format === "animated_reel" && !job.tasks.some((t) => t.kind === "i2v")) {
    const pro = await getProSettings();
    const s = spec(job);
    for (const k of job.tasks.filter((t) => t.kind === "keyframe").sort((a, b) => a.sceneIndex - b.sceneIndex)) {
      const media = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: k.mediaId! } });
      const sc = s.scenes[k.sceneIndex];
      await prisma.proTask.create({ data: { jobId, kind: "i2v", sceneIndex: k.sceneIndex, model: pro.models.imageToVideo, input: imageToVideoInput(pro.models.imageToVideo, `${sc.motion || "gentle camera move"}. ${s.character_style_bible}`.slice(0, 1800), publicUrl(media), s.negative_prompt) as object } });
    }
    await enqueueSystem("pro_step", { jobId });
    return;
  }
  await setStage(jobId, "render");
  await enqueueSystem("pro_step", { jobId });
}

/** Background poller (every minute): finishes tasks whose webhook never arrived (e.g. no public address). */
export async function pollFal(): Promise<{ checked: number; finished: number }> {
  const tasks = await prismaBase.proTask.findMany({ where: { state: "submitted" }, include: { job: { select: { organizationId: true, status: true } } }, take: 50 });
  let finished = 0;
  for (const t of tasks) {
    if (!t.job.organizationId || t.job.status !== "running") continue;
    await withOrg(t.job.organizationId, async () => {
      try {
        const key = await falKey();
        if (!key || !t.statusUrl || !t.responseUrl) return;
        const st = await falStatus(key.key, t.statusUrl);
        if (st.status !== "COMPLETED") {
          if (t.submittedAt && Date.now() - t.submittedAt.getTime() > 45 * 60_000) await completeTask(t.id, null, "Timed out after 45 minutes");
          return;
        }
        try {
          await completeTask(t.id, await falResult(key.key, t.responseUrl));
        } catch (err) {
          await completeTask(t.id, null, (err as Error).message);
        }
        finished++;
      } catch (err) {
        logger.warn({ task: t.id, err: (err as Error).message }, "fal poll failed");
      }
    });
  }
  // Retry tasks whose submission failed for a passing reason.
  const pending = await prismaBase.proTask.findMany({ where: { state: "pending", attempts: { gt: 0 } }, include: { job: { select: { organizationId: true, status: true, id: true } } }, take: 20 });
  for (const p of pending) {
    if (p.job.organizationId && p.job.status === "running") await withOrg(p.job.organizationId, () => submitPending(p.job.id).catch((e) => failJob(p.job.id, (e as Error).message)));
  }
  return { checked: tasks.length, finished };
}

/** Webhook from fal.ai (signature already checked). */
export async function handleFalWebhook(body: { request_id?: string; gateway_request_id?: string; status?: string; payload?: unknown; error?: string | null }) {
  const ids = [body.request_id, body.gateway_request_id].filter((x): x is string => !!x);
  const task = await prismaBase.proTask.findFirst({ where: { requestId: { in: ids } }, include: { job: { select: { organizationId: true } } } });
  if (!task?.job.organizationId) return false;
  await withOrg(task.job.organizationId, () => completeTask(task.id, body.payload, body.status === "OK" ? null : body.error ?? "fal.ai reported an error"));
  return true;
}

// ── Render and post ──

async function musicBed(): Promise<Buffer | undefined> {
  const tracks = await prisma.mediaAsset.findMany({ where: { kind: "audio", tags: { has: "music" }, approvedForUse: true }, take: 20 });
  if (!tracks.length) return undefined;
  return readMedia(tracks[Math.floor(Math.random() * tracks.length)]);
}

async function render(job: ProJob, pro: ProSettings) {
  const s = spec(job);
  const format = job.format as ProFormat;
  const tasks = await prisma.proTask.findMany({ where: { jobId: job.id, state: "done" }, orderBy: { sceneIndex: "asc" } });
  const pick = (kind: string[]) => tasks.filter((t) => kind.includes(t.kind)).sort((a, b) => a.sceneIndex - b.sceneIndex);
  const media = async (kind: string[]) => Promise.all(pick(kind).map(async (t) => readMedia(await prisma.mediaAsset.findUniqueOrThrow({ where: { id: t.mediaId! } }))));
  const brand = await loadBrandContext();
  const outputs: MediaAsset[] = [];
  const footer = brand.whatsapp ? `WhatsApp ${brand.whatsapp}` : brand.phone ? `Call ${brand.phone}` : undefined;
  if (isReel(format)) {
    const voice = job.voice as unknown as VoiceInfo | null;
    const voiceAudio = voice?.mediaId ? await readMedia(await prisma.mediaAsset.findUniqueOrThrow({ where: { id: voice.mediaId } })) : undefined;
    let parts: ReelPart[];
    if (format === "photo_carousel_reel") {
      const imgs = await media(["image"]);
      const per = voice?.durationSec ? Math.max(2.5, (voice.durationSec + 0.6) / imgs.length) : 3.5;
      parts = imgs.map((d) => ({ kind: "image" as const, data: d, durationSec: per }));
    } else {
      const kinds = format === "animated_reel" ? ["i2v"] : format === "avatar_reel" ? ["avatar"] : ["video"];
      const clips = await media(kinds);
      const models = pick(kinds).map((t) => t.model);
      parts = clips.map((d, i) => ({ kind: "video" as const, data: d, durationSec: format === "avatar_reel" ? (voice?.durationSec ?? 20) : clipSeconds(models[i]) }));
    }
    const reel = await assembleReel({
      parts, voice: format === "avatar_reel" ? undefined : voiceAudio, voiceFromVideo: format === "avatar_reel",
      music: await musicBed(), musicVolume: pro.musicVolume, logo: pro.watermark ? brand.logo : undefined,
      subtitles: pro.subtitles && voice?.words?.length ? buildAss(voice.words, { highlight: brand.secondary }) : undefined,
    });
    outputs.push(await saveMedia({ data: reel.data, mimeType: "video/mp4", origin: "RENDERED_CREATIVE", title: `Pro Reel: ${s.title}`.slice(0, 200), tags: ["pro", format, "final"], width: 1080, height: 1920, durationSec: reel.durationSec, description: tasks.some((t) => t.model === CAMPUS_MODEL || (t.input as { campusPhoto?: string })?.campusPhoto) || tasks.some((t) => t.kind === "video" && t.model === pro.models.imageToVideo)
      ? "Pro Reel with the school's own campus photos and AI-generated footage; people in AI shots are not real students or staff."
      : "Pro Reel made with AI-generated footage; people shown are not real students or staff." }));
  } else {
    const imgs = await media(["image"]);
    const real = pick(["image"]).map((t) => t.model === CAMPUS_MODEL);
    for (let i = 0; i < imgs.length; i++) {
      const sc = s.scenes[i];
      const card = await renderCard({ image: imgs[i], headline: sc.slide_headline || s.hook_line, subtext: sc.slide_subtext, index: i + 1, total: imgs.length, brand: { primary: brand.primary, secondary: brand.secondary, accent: brand.accent }, logo: brand.logo, footer });
      outputs.push(await saveMedia({ data: card, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `Pro ${format === "carousel" ? `slide ${i + 1}` : "post"}: ${s.title}`.slice(0, 200), tags: ["pro", format, "final"], description: real[i] ? "Card made with the school's own photo." : "Card made with an AI-generated picture; people shown are not real students or staff." }));
    }
  }
  const post = await constructPost(job, s, outputs);
  await setStage(job.id, "ready", { status: "ready", outputs: outputs.map((o) => ({ mediaId: o.id, kind: o.kind })) as object, postId: post.id });
  if (post.status === "APPROVED" || post.status === "SCHEDULED") return; // autonomous: no approval alert needed
  await notify({ event: "approval_needed", title: `Pro post ready: ${s.title}`, body: `${post.status === "PENDING_APPROVAL" ? "Waiting for your approval." : "Approved."} Cost about $${job.costUsd.toFixed(2)}.`, data: { postId: post.id, url: `/m?post=${post.id}`, image: outputs[0]?.kind === "image" ? publicUrl(outputs[0]) : undefined }, dedupeKey: `proready:${job.id}` });
}

/** Facebook's few tags first (the publisher gives Facebook the first 5), then the rest of Instagram's. */
export function proTags(s: Pick<ProductionSpec, "instagram_hashtags" | "facebook_hashtags">): string[] {
  const norm = (h: string) => `#${h.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")}`;
  const out: string[] = [];
  for (const h of [...s.facebook_hashtags, ...s.instagram_hashtags].map(norm)) if (h.length > 1 && !out.some((x) => x.toLowerCase() === h.toLowerCase())) out.push(h);
  return out.slice(0, Math.max(12, s.instagram_hashtags.length));
}

const FORMAT_MAP: Record<ProFormat, "REEL" | "CAROUSEL" | "IMAGE"> = { avatar_reel: "REEL", animated_reel: "REEL", cinematic_reel: "REEL", photo_carousel_reel: "REEL", carousel: "CAROUSEL", photo_post: "IMAGE" };

/** Turns the finished media into a normal post (so Approval Queue, Calendar and publishing all work as usual). */
async function constructPost(job: ProJob, s: ProductionSpec, outputs: MediaAsset[]) {
  const settings = await getSettings();
  const target = job.postId ? await prisma.contentPost.findUnique({ where: { id: job.postId } }) : null;
  const fields = {
      title: s.title.slice(0, 200), category: "BRAND" as const, format: FORMAT_MAP[job.format as ProFormat], platforms: job.channels as ("FACEBOOK" | "INSTAGRAM")[],
      status: "DRAFT" as const, language: job.language, brief: job.idea, hook: s.hook_line, captionFacebook: s.facebook_caption, captionInstagram: s.instagram_caption,
      hashtags: proTags(s), overlayHeadline: s.scenes[0]?.slide_headline || null, overlaySubtext: s.scenes[0]?.slide_subtext || null,
      firstComment: s.first_comment || null, altText: s.alt_text || null, proJobId: job.id, createdBy: job.createdBy && job.createdBy !== "auto" ? "user" : "ai",
      aiMeta: { pro: true, auto: job.createdBy === "auto", format: job.format, costUsd: job.costUsd, scenes: s.scenes.map((x) => ({ prompt: x.visual_prompt, narration: x.narration_text })) },
  };
  // A planned (calendar) Pro post is filled in place, keeping its date; a Studio job makes a new post.
  const post = target
    ? await prisma.contentPost.update({ where: { id: target.id }, data: { ...fields, status: "DRAFT", version: { increment: 1 } } })
    : await prisma.contentPost.create({ data: fields });
  if (target) await prisma.postMedia.deleteMany({ where: { postId: post.id } });
  for (const [i, m] of outputs.entries()) await prisma.postMedia.create({ data: { postId: post.id, mediaId: m.id, position: i, role: "final" } });
  const v = await validateForMeta(post.id);
  const safety = await checkPost(post, outputs, { llm: false });
  // Same rule as everyday posts: approval mode (or any flag, or no date) → Approval Queue; autonomous → approved and scheduled.
  const safetyStatus = v.ok ? safety.status : "flagged";
  // An approved monthly-plan item was already approved with its expected output, so it goes out automatically
  // (unless a check flags it); other Pro posts follow the operating mode.
  const planApproved = job.createdBy === "auto";
  const autonomous = (planApproved || settings.operatingMode !== "approval") && safetyStatus === "passed" && !!post.scheduledAt && post.scheduledAt > new Date();
  let updated = await prisma.contentPost.update({
    where: { id: post.id },
    data: { safetyStatus, safetyNotes: { ...safety, metaSpec: v } as object, status: autonomous ? "APPROVED" : "PENDING_APPROVAL", autonomous },
  });
  if (autonomous) updated = await schedulePublishing(post.id);
  else if (post.scheduledAt) await notifyDayIfReady(post.id).catch(() => false);
  await snapshotVersion(post.id, "ai", "pro studio");
  await audit({ actor: "ai", action: "pro.post_constructed", entityType: "post", entityId: post.id, details: { jobId: job.id, format: job.format, costUsd: job.costUsd } });
  return updated;
}

/** Starts a new Pro job (the worker does the rest). */
export async function startProJob(input: { format: ProFormat; idea: string; channels: string[]; tone?: string; language?: string; userId?: string }) {
  const pro = await getProSettings();
  const job = await prisma.proJob.create({
    data: { format: input.format, idea: input.idea, channels: input.channels, tone: input.tone, language: input.language ?? "en", stage: "prompt", createdBy: input.userId, estimateUsd: estimateCost(input.format, pro.prices, { models: pro.models }) },
  });
  await enqueueSystem("pro_step", { jobId: job.id });
  return job;
}

export { currentOrgId };
