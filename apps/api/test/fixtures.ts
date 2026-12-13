import sharp from "sharp";
import { prisma } from "../src/lib/db.js";
import { saveMedia } from "../src/lib/storage.js";
import type { PostFormat, Platform } from "../src/generated/prisma/enums.js";

let n = 0;

/** A ready-to-publish post with a small final image (and cover for reels). */
export async function readyPost(o: { format?: PostFormat; platforms?: Platform[]; at?: Date; caption?: string; status?: "APPROVED" | "SCHEDULED" } = {}) {
  n++;
  const img = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: { r: 20 + n, g: 60, b: 120 } } }).jpeg().toBuffer();
  const media = await saveMedia({ data: img, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE", title: `test ${n}` });
  const caption = o.caption ?? `Reading together for ten minutes a day builds lifelong habits. Test post ${"abcdefghijklmnopqrstuvwxyz"[n % 26]}${"zyxwvutsrqponmlkjihgfedcba"[Math.floor(n / 26) % 26]}${Math.random().toString(36).replace(/[0-9.]/g, "")}`;
  const post = await prisma.contentPost.create({
    data: {
      title: `Test post ${n}`, category: "PARENT_EDUCATION", format: o.format ?? "IMAGE", platforms: o.platforms ?? ["FACEBOOK", "INSTAGRAM"],
      status: o.status ?? "APPROVED", captionFacebook: caption, captionInstagram: caption, hashtags: ["#Gaya", "#ParentingTips"],
      scheduledAt: o.at ?? new Date(Date.now() - 1000), safetyStatus: "passed", contentHash: `hash-${n}-${Date.now()}`,
    },
  });
  const finals = o.format === "CAROUSEL" ? 3 : 1;
  for (let i = 0; i < finals; i++) {
    const m = i === 0 ? media : await saveMedia({ data: img, mimeType: "image/jpeg", origin: "RENDERED_CREATIVE" });
    await prisma.postMedia.create({ data: { postId: post.id, mediaId: m.id, role: "final", position: i } });
  }
  return post;
}
