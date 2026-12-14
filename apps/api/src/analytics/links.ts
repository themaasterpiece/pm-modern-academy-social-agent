import { env } from "../config/env.js";
import { prisma } from "../lib/db.js";
import { randomToken } from "../lib/crypto.js";
import type { ContentPost, Platform } from "../generated/prisma/client.js";

/** Creates (once) a tracked short link per post+platform so website clicks and enquiries can be attributed. */
export async function trackedLink(post: ContentPost, platform: Platform): Promise<string | null> {
  const school = await prisma.schoolProfile.findUnique({ where: { id: "school" } });
  const target = post.ctaLink || school?.website;
  if (!target) return null;
  let link = await prisma.trackedLink.findFirst({ where: { postId: post.id, platform, NOT: { target: { startsWith: "https://wa.me/" } } } });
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

/** wa.me click-to-chat link that opens WhatsApp with "Hi" typed in. Indian 10-digit numbers get the 91 prefix. */
export function whatsappUrl(number: string | null | undefined, text = "Hi"): string | null {
  if (!number) return null;
  let digits = number.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Tracked short link to the school's WhatsApp chat, so chats started from a post are counted. */
export async function trackedWhatsappLink(post: ContentPost, platform: Platform): Promise<string | null> {
  const school = await prisma.schoolProfile.findUnique({ where: { id: "school" } });
  const target = whatsappUrl(school?.whatsapp);
  if (!target) return null;
  let link = await prisma.trackedLink.findFirst({ where: { postId: post.id, platform, target } });
  if (!link) link = await prisma.trackedLink.create({ data: { code: randomToken(5).replace(/[-_]/g, "x"), target, postId: post.id, platform } });
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/r/${link.code}`;
}

/**
 * Facebook captions get clickable tracked links (website, and WhatsApp chat starting with "Hi").
 * Instagram captions can't hold clickable links, so they get the WhatsApp number as text instead.
 */
export async function trackedCaption(post: ContentPost, platform: Platform, caption: string): Promise<string> {
  const school = await prisma.schoolProfile.findUnique({ where: { id: "school" } });
  if (platform !== "FACEBOOK") {
    const wa = school?.whatsapp && whatsappUrl(school.whatsapp) ? `\n💬 WhatsApp us: ${school.whatsapp}` : "";
    return wa && !caption.includes(school!.whatsapp!) ? `${caption}${wa}` : caption;
  }
  const lines: string[] = [];
  const wa = await trackedWhatsappLink(post, platform);
  if (wa && !caption.includes(wa)) lines.push(`💬 WhatsApp us (tap to chat): ${wa}`);
  const link = await trackedLink(post, platform);
  if (link && !caption.includes(link)) lines.push(`🔗 ${link}`);
  return lines.length ? `${caption}\n\n${lines.join("\n")}` : caption;
}
