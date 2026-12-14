import webpush from "web-push";
import { env } from "../config/env.js";
import { prisma } from "../lib/db.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { logger } from "../lib/logger.js";
import type { NotifyInput } from "./index.js";

/**
 * Web Push (the browser's own notification service) for the phone approval app. No third-party account:
 * the VAPID key pair is generated once and kept in SystemSetting (private key encrypted).
 */
const KEY = "vapid";
let cached: { publicKey: string; privateKey: string } | null = null;

export async function vapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  if (cached) return cached;
  const row = await prisma.systemSetting.findUnique({ where: { key: KEY } });
  if (row) {
    const v = row.value as { publicKey: string; privateKeyEnc: string };
    cached = { publicKey: v.publicKey, privateKey: decrypt(v.privateKeyEnc) };
    return cached;
  }
  const k = webpush.generateVAPIDKeys();
  try {
    await prisma.systemSetting.create({ data: { key: KEY, value: { publicKey: k.publicKey, privateKeyEnc: encrypt(k.privateKey) } } });
  } catch (err) {
    // Another process created it at the same moment: use that one.
    const again = await prisma.systemSetting.findUnique({ where: { key: KEY } });
    if (!again) throw err;
    const v = again.value as { publicKey: string; privateKeyEnc: string };
    return (cached = { publicKey: v.publicKey, privateKey: decrypt(v.privateKeyEnc) });
  }
  cached = k;
  return k;
}

export interface PushPayload { title: string; body: string; url: string; image?: string; tag?: string }

/** Builds the notification shown on the phone from a notify() call. */
export function payloadFor(n: NotifyInput): PushPayload {
  const d = (n.data ?? {}) as { postId?: string; url?: string; image?: string };
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const url = d.url ?? (d.postId ? `/m?post=${encodeURIComponent(d.postId)}` : "/m");
  return { title: n.title, body: n.body.slice(0, 180), url: url.startsWith("http") ? url : `${base}${url}`, image: d.image, tag: d.postId ?? n.event };
}

/** Sends to one stored subscription (JSON in NotificationChannel.target). Removes subscriptions the browser has dropped. */
export async function sendPush(target: string, n: NotifyInput): Promise<void> {
  const { publicKey, privateKey } = await vapidKeys();
  const sub = JSON.parse(target) as webpush.PushSubscription;
  try {
    await webpush.sendNotification(sub, JSON.stringify(payloadFor(n)), {
      TTL: 24 * 3600,
      urgency: "high",
      vapidDetails: { subject: env.PUBLIC_BASE_URL.startsWith("https") ? env.PUBLIC_BASE_URL : "mailto:admin@localhost", publicKey, privateKey },
    });
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      await prisma.notificationChannel.deleteMany({ where: { kind: "push", target } });
      logger.info("push subscription expired and was removed");
    }
    throw new Error(`Push failed${status ? ` (${status})` : ""}`);
  }
}
