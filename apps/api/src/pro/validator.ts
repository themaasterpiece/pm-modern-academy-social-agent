import sharp from "sharp";
import { prisma } from "../lib/db.js";
import { publicUrl, readMedia } from "../lib/storage.js";

export interface MetaSpecResult {
  ok: boolean;
  issues: string[];
  warnings: string[];
}

const IG_CAPTION_MAX = 2200;
const IG_TAGS_MAX = 30;
const REEL_MIN_SEC = 3;
const REEL_MAX_SEC = 90;
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;

function captionWithTags(caption: string | null | undefined, tags: string[]) {
  const t = tags.map((h) => `#${h.replace(/^#/, "")}`).join(" ");
  return [caption ?? "", t].filter(Boolean).join("\n\n");
}

/** Checks a finished post against Meta's published limits before it goes to approval. */
export async function validateForMeta(postId: string): Promise<MetaSpecResult> {
  const post = await prisma.contentPost.findUniqueOrThrow({
    where: { id: postId },
    include: { media: { include: { media: true }, orderBy: { position: "asc" } } },
  });
  const issues: string[] = [];
  const warnings: string[] = [];
  const media = post.media.filter((m) => m.role === "final").map((m) => m.media);
  const platforms = post.platforms as string[];

  if (!media.length) issues.push("No finished media attached.");
  for (const m of media) {
    const url = publicUrl(m);
    if (!/^https:\/\//.test(url)) warnings.push(`Media URL is not public HTTPS (${url.slice(0, 40)}…); Meta can't fetch it until the site runs on HTTPS.`);
  }

  if (post.format === "REEL") {
    const v = media[0];
    if (!v || v.kind !== "video") issues.push("A Reel needs one MP4 video.");
    else {
      if (v.mimeType !== "video/mp4") issues.push("Reel must be MP4.");
      if (v.width && v.height && Math.abs(v.width / v.height - 9 / 16) > 0.01) issues.push(`Reel must be 9:16 (got ${v.width}×${v.height}).`);
      const d = v.durationSec ?? 0;
      if (d < REEL_MIN_SEC || d > REEL_MAX_SEC) issues.push(`Reel length must be ${REEL_MIN_SEC}–${REEL_MAX_SEC} s (got ${d.toFixed(1)} s).`);
      if (v.bytes > MAX_VIDEO_BYTES) issues.push("Reel file is larger than 1 GB.");
    }
  } else {
    const imgs = media.filter((m) => m.kind === "image");
    if (imgs.length !== media.length) issues.push("Image posts can only contain pictures.");
    if (post.format === "CAROUSEL" && (imgs.length < 2 || imgs.length > 10)) issues.push(`A carousel needs 2–10 pictures (got ${imgs.length}).`);
    if (post.format === "IMAGE" && imgs.length !== 1) issues.push(`A photo post needs exactly 1 picture (got ${imgs.length}).`);
    const sizes = new Set<string>();
    for (const m of imgs) {
      let { width, height } = m;
      if (!width || !height) {
        const meta = await sharp(await readMedia(m)).metadata();
        width = meta.width ?? null;
        height = meta.height ?? null;
      }
      if (m.mimeType !== "image/jpeg") warnings.push(`Picture ${m.title ?? m.id} is not JPEG; Instagram prefers JPEG.`);
      if (width && height) {
        sizes.add(`${width}x${height}`);
        const r = width / height;
        if (r < 0.8 - 0.01 || r > 1.91 + 0.01) issues.push(`Picture ratio ${width}×${height} is outside Instagram's 4:5 to 1.91:1 range.`);
      }
    }
    if (post.format === "CAROUSEL" && sizes.size > 1) warnings.push("Carousel pictures have different sizes; Instagram crops them all to the first one's shape.");
  }

  if (platforms.includes("INSTAGRAM")) {
    const full = captionWithTags(post.captionInstagram, post.hashtags);
    if (full.length > IG_CAPTION_MAX) issues.push(`Instagram caption with hashtags is ${full.length} characters (max ${IG_CAPTION_MAX}).`);
    if (post.hashtags.length > IG_TAGS_MAX) issues.push(`Instagram allows at most ${IG_TAGS_MAX} hashtags (got ${post.hashtags.length}).`);
    if (!post.captionInstagram?.trim()) issues.push("Instagram caption is empty.");
  }
  if (platforms.includes("FACEBOOK") && !post.captionFacebook?.trim()) issues.push("Facebook caption is empty.");
  if (post.altText && post.altText.length > 1000) warnings.push("Alt text is long; keep it under 1,000 characters.");

  return { ok: issues.length === 0, issues, warnings };
}
