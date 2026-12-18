import { prisma } from "../lib/db.js";
import { publicUrl, readMedia } from "../lib/storage.js";
import { graph, MetaError, ruploadBase } from "./graph.js";
import { tokenParams } from "./oauth.js";
import { env } from "../config/env.js";
import { getSettings } from "../lib/settings.js";
import type { ContentPost, MediaAsset, PublishingJob, SocialAccount } from "../generated/prisma/client.js";

export interface PublishContext {
  job: PublishingJob;
  post: ContentPost;
  account: SocialAccount;
  token: string;
  finals: MediaAsset[];
  cover?: MediaAsset | null;
  caption: string;
  locationId?: string | null;
  log: (step: string, data?: unknown) => void;
}

export interface PublishResult {
  externalId: string;
  permalink?: string;
  containerId?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Saves partial progress (e.g. IG container id) so a retry resumes instead of duplicating. */
async function saveProgress(jobId: string, data: { containerId?: string | null }) {
  await prisma.publishingJob.update({ where: { id: jobId }, data });
}

// ───────────────────────────── Facebook Page ─────────────────────────────

export async function publishFacebook(c: PublishContext): Promise<PublishResult> {
  const pageId = c.account.externalId;
  const t = tokenParams(c.token);
  const images = c.finals.filter((m) => m.kind === "image");
  if (env.META_MODE === "live" && (await getSettings()).fbWhatsappButton && (c.post.format === "IMAGE" || c.post.format === "CAROUSEL") && images.length) {
   try {
    // Same pictures, but as share cards with Meta's WhatsApp button: the button and the picture open WhatsApp.
    const headline = (c.post.overlayHeadline ?? c.post.title).slice(0, 100);
    const card = (img: MediaAsset, i: number, text?: string, shape: "wide" | "square" = "wide") => shareUrl(img, i === 0 ? headline : text || headline, shape);
    if (c.post.format === "IMAGE" || images.length === 1) {
      const r = await graph.post<{ id: string }>(`${pageId}/feed`, { message: c.caption, link: card(images[0], 0), call_to_action: JSON.stringify(WA_CTA), ...t });
      c.log("fb.image_whatsapp", r);
      return { externalId: r.id, permalink: await fbPermalink(r.id, c.token) };
    }
    const slides = ((c.post.aiMeta as { slides?: { headline: string }[] } | null)?.slides ?? []);
    const kids = images.slice(0, 10).map((img, i) => ({ link: card(img, i, slides[i]?.headline, "square"), call_to_action: WA_CTA }));
    const r = await graph.post<{ id: string }>(`${pageId}/feed`, { message: c.caption, link: kids[0].link, child_attachments: JSON.stringify(kids), multi_share_optimized: "false", multi_share_end_card: "false", call_to_action: JSON.stringify(WA_CTA), ...t });
    c.log("fb.carousel_whatsapp", r);
    return { externalId: r.id, permalink: await fbPermalink(r.id, c.token) };
   } catch (err) {
    // E.g. WhatsApp not linked to the Page: publish the normal photo post instead of failing.
    if (!(err instanceof MetaError) || err.httpStatus >= 500) throw err;
    c.log("fb.whatsapp_button_skipped", { error: err.message });
   }
  }
  switch (c.post.format) {
    case "IMAGE": {
      const r = await graph.post<{ id: string; post_id?: string }>(`${pageId}/photos`, { url: publicUrl(images[0]), message: c.caption, published: true, ...t });
      c.log("fb.photo", r);
      return { externalId: r.post_id ?? r.id, permalink: await fbPermalink(r.post_id ?? r.id, c.token) };
    }
    case "CAROUSEL": {
      // Multi-photo post: upload unpublished photos, then attach them to one feed post.
      const ids: string[] = [];
      for (const img of images.slice(0, 10)) {
        const r = await graph.post<{ id: string }>(`${pageId}/photos`, { url: publicUrl(img), published: false, ...t });
        ids.push(r.id);
      }
      const params: Record<string, string> = { message: c.caption };
      ids.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
      const r = await graph.post<{ id: string }>(`${pageId}/feed`, { ...params, ...t });
      c.log("fb.multi_photo", { photos: ids, post: r });
      return { externalId: r.id, permalink: await fbPermalink(r.id, c.token) };
    }
    case "REEL": {
      const video = c.finals.find((m) => m.kind === "video");
      if (!video) throw new MetaError("Reel has no video file", 400, 100);
      let videoId = c.job.containerId;
      if (!videoId) {
        const start = await graph.post<{ video_id: string; upload_url?: string }>(`${pageId}/video_reels`, { upload_phase: "start", ...t });
        c.log("fb.reel.start", start);
        // Send the bytes ourselves: Meta's URL fetcher (meta-externalagent) is refused by
        // Cloudflare's managed robots.txt, which made file_url uploads fail with 422.
        const up = env.META_MODE === "live" && start.upload_url ? start.upload_url : `${ruploadBase()}/${start.video_id}`;
        await graph.uploadBytes(up, await readMedia(video), c.token);
        c.log("fb.reel.uploaded", { videoId: start.video_id });
        // Only remember the video once it is uploaded, so a retry never "finishes" an empty upload.
        videoId = start.video_id;
        await saveProgress(c.job.id, { containerId: videoId });
      }
      const fin = await graph.post<{ success: boolean; post_id?: string }>(`${pageId}/video_reels`, { upload_phase: "finish", video_id: videoId, video_state: "PUBLISHED", description: c.caption, ...t });
      c.log("fb.reel.finish", fin);
      if (!fin.success) throw new MetaError("Reel finish phase did not succeed", 500);
      return { externalId: fin.post_id ?? videoId, containerId: videoId, permalink: `https://www.facebook.com/reel/${videoId}` };
    }
    case "STORY": {
      const photo = await graph.post<{ id: string }>(`${pageId}/photos`, { url: publicUrl(images[0]), published: false, ...t });
      const r = await graph.post<{ success?: boolean; post_id?: string }>(`${pageId}/photo_stories`, { photo_id: photo.id, ...t });
      c.log("fb.story", r);
      return { externalId: r.post_id ?? photo.id };
    }
  }
}

const WA_CTA = { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP" } };

function shareUrl(img: MediaAsset, title: string, shape: "wide" | "square" = "wide"): string {
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/media/s/${img.publicToken}?f=${shape}&t=${encodeURIComponent(title)}`;
}

async function fbPermalink(id: string, token: string): Promise<string | undefined> {
  try {
    const r = await graph.get<{ permalink_url?: string }>(id, { fields: "permalink_url", ...tokenParams(token) });
    return r.permalink_url;
  } catch {
    return undefined;
  }
}

// ───────────────────────────── Instagram ─────────────────────────────

async function waitForContainer(id: string, token: string, maxWaitMs: number): Promise<string> {
  const deadline = Date.now() + maxWaitMs;
  let delay = 1500;
  for (;;) {
    const r = await graph.get<{ status_code?: string; status?: string }>(id, { fields: "status_code,status", ...tokenParams(token) });
    const s = r.status_code ?? "IN_PROGRESS";
    if (s !== "IN_PROGRESS") return s;
    if (Date.now() > deadline) return "IN_PROGRESS";
    await sleep(delay);
    delay = Math.min(delay * 1.6, 10_000);
  }
}

export async function igQuota(igUserId: string, token: string): Promise<{ used: number; total: number }> {
  try {
    const r = await graph.get<{ data: { quota_usage?: number; config?: { quota_total?: number } }[] }>(`${igUserId}/content_publishing_limit`, { fields: "quota_usage,config", ...tokenParams(token) });
    return { used: r.data?.[0]?.quota_usage ?? 0, total: r.data?.[0]?.config?.quota_total ?? 100 };
  } catch {
    return { used: 0, total: 100 };
  }
}

async function findRecentByCaption(igUserId: string, token: string, caption: string): Promise<string | null> {
  const r = await graph.get<{ data: { id: string; caption?: string }[] }>(`${igUserId}/media`, { fields: "id,caption,timestamp", limit: 10, ...tokenParams(token) });
  const head = caption.slice(0, 60);
  return r.data?.find((m) => (m.caption ?? "").startsWith(head))?.id ?? null;
}

export async function publishInstagram(c: PublishContext): Promise<PublishResult> {
  const ig = c.account.externalId;
  const t = tokenParams(c.token);
  const quota = await igQuota(ig, c.token);
  if (quota.used >= quota.total) throw new MetaError(`Instagram daily publishing limit reached (${quota.used}/${quota.total})`, 429, 4);

  let containerId = c.job.containerId;
  if (containerId) {
    // Resume: check what happened to the container created by a previous attempt.
    const status = await waitForContainer(containerId, c.token, 5_000);
    c.log("ig.resume", { containerId, status });
    if (status === "PUBLISHED") {
      const existing = await findRecentByCaption(ig, c.token, c.caption);
      if (existing) return { externalId: existing, containerId, permalink: await igPermalink(existing, c.token) };
    }
    if (status === "EXPIRED" || status === "ERROR") containerId = null;
  }

  if (!containerId) {
    const images = c.finals.filter((m) => m.kind === "image");
    const loc = c.locationId ? { location_id: c.locationId } : {};
    switch (c.post.format) {
      case "IMAGE": {
        const r = await graph.post<{ id: string }>(`${ig}/media`, { image_url: publicUrl(images[0]), caption: c.caption, ...(c.post.altText ? { alt_text: c.post.altText.slice(0, 1000) } : {}), ...loc, ...t });
        containerId = r.id;
        break;
      }
      case "CAROUSEL": {
        const children: string[] = [];
        for (const img of images.slice(0, 10)) {
          const r = await graph.post<{ id: string }>(`${ig}/media`, { image_url: publicUrl(img), is_carousel_item: true, ...(c.post.altText ? { alt_text: c.post.altText.slice(0, 1000) } : {}), ...t });
          children.push(r.id);
        }
        for (const ch of children) {
          const s = await waitForContainer(ch, c.token, 60_000);
          if (s === "ERROR") throw new MetaError(`Carousel item ${ch} failed processing`, 400, 100);
        }
        const r = await graph.post<{ id: string }>(`${ig}/media`, { media_type: "CAROUSEL", children: children.join(","), caption: c.caption, ...loc, ...t });
        containerId = r.id;
        break;
      }
      case "REEL": {
        const video = c.finals.find((m) => m.kind === "video");
        if (!video) throw new MetaError("Reel has no video file", 400, 100);
        const r = await graph.post<{ id: string }>(`${ig}/media`, {
          media_type: "REELS", video_url: publicUrl(video), caption: c.caption, share_to_feed: true,
          ...(c.cover ? { cover_url: publicUrl(c.cover) } : { thumb_offset: 1000 }), ...loc, ...t,
        });
        containerId = r.id;
        break;
      }
      case "STORY": {
        const media = c.finals[0];
        const r = await graph.post<{ id: string }>(`${ig}/media`, { media_type: "STORIES", ...(media.kind === "video" ? { video_url: publicUrl(media) } : { image_url: publicUrl(media) }), ...t });
        containerId = r.id;
        break;
      }
    }
    await saveProgress(c.job.id, { containerId });
    c.log("ig.container", { containerId });
  }

  const status = await waitForContainer(containerId!, c.token, c.post.format === "REEL" ? 120_000 : 45_000);
  if (status === "IN_PROGRESS") throw new MetaError("Instagram is still processing the media", 400, 9007, 2207027);
  if (status === "ERROR") {
    await saveProgress(c.job.id, { containerId: null });
    throw new MetaError("Instagram could not process the media (check format/size and that the public media URL is reachable)", 400, 100, 2207026);
  }
  if (status === "EXPIRED") {
    await saveProgress(c.job.id, { containerId: null });
    throw new MetaError("Instagram container expired before publishing", 400, 9007);
  }
  const pub = await graph.post<{ id: string }>(`${ig}/media_publish`, { creation_id: containerId!, ...t });
  c.log("ig.publish", pub);
  return { externalId: pub.id, containerId: containerId!, permalink: await igPermalink(pub.id, c.token) };
}

async function igPermalink(id: string, token: string): Promise<string | undefined> {
  try {
    const r = await graph.get<{ permalink?: string }>(id, { fields: "permalink", ...tokenParams(token) });
    return r.permalink;
  } catch {
    return undefined;
  }
}
