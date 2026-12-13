import { env } from "../config/env.js";
import { prisma } from "../lib/db.js";
import { randomToken } from "../lib/crypto.js";
import type { ContentPost, Platform } from "../generated/prisma/client.js";

/** Creates (once) a tracked short link per post+platform so website clicks and enquiries can be attributed. */
export async function trackedLink(post: ContentPost, platform: Platform): Promise<string | null> {
  const school = await prisma.schoolProfile.findUnique({ where: { id: "school" } });
  const target = post.ctaLink || school?.website;
  if (!target) return null;
  let link = await prisma.trackedLink.findFirst({ where: { postId: post.id, platform } });
  if (!link) {
    const url = new URL(target);
    url.searchParams.set("utm_source", platform.toLowerCase());
    url.searchParams.set("utm_medium", "social");
    url.searchParams.set("utm_campaign", post.category.toLowerCase());
    url.searchParams.set("utm_content", post.id);
    link = await prisma.trackedLink.create({ data: { code: randomToken(5).replace(/[-_]/g, "x"), target: url.toString(), postId: post.id, platform } });
  }
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/r/${link.code}`;
}

/** Facebook captions get a clickable tracked link; Instagram captions can't hold links, so they keep "link in bio". */
export async function trackedCaption(post: ContentPost, platform: Platform, caption: string): Promise<string> {
  if (platform !== "FACEBOOK") return caption;
  const link = await trackedLink(post, platform);
  return link && !caption.includes(link) ? `${caption}\n🔗 ${link}` : caption;
}
