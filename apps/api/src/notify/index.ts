import { prisma } from "../lib/db.js";
import { currentOrg, orgPath } from "../lib/orgInfo.js";
import { logger } from "../lib/logger.js";
import { emailConfigured, sendEmail } from "./email.js";
import { payloadFor, sendPush } from "./push.js";
import { sendWaha, wahaConfigured } from "./waha.js";

export type NotifyEvent =
  | "daily_summary" | "publish_failed" | "token_expiry" | "ai_failure" | "competitor_report"
  | "weekly_report" | "enquiry_trends" | "monthly_strategy" | "approval_needed" | "system";

export interface NotifyInput {
  event: NotifyEvent;
  /** data.postId / data.url / data.image are used by phone push and WhatsApp alerts. */
  severity?: "info" | "warning" | "critical";
  title: string;
  body: string;
  data?: unknown;
  /** Prevents the same alert being sent twice (e.g. one quota alert per provider per day). */
  dedupeKey?: string;
}

/**
 * Channel interface. Email is implemented; WhatsApp is a ready slot for an authorised provider
 * (WhatsApp Cloud API / BSP) — register it here when credentials exist.
 */
export interface ChannelSender {
  kind: string;
  send(target: string, n: NotifyInput): Promise<void>;
}

const senders: Record<string, ChannelSender> = {
  email: {
    kind: "email",
    async send(target, n) {
      if (!emailConfigured() && process.env.NODE_ENV !== "test") throw new Error("SMTP not configured");
      await sendEmail(target, `[${(await currentOrg()).name} Social] ${n.title}`, n.body);
    },
  },
  whatsapp: {
    kind: "whatsapp",
    async send(target, n) {
      if (!wahaConfigured()) throw new Error("WhatsApp is not configured (set WAHA_URL and WAHA_API_KEY in .env)");
      const p = payloadFor(n);
      await sendWaha(target, `*${n.title}*\n${n.body}\n\n${p.url}`);
    },
  },
  push: {
    kind: "push",
    send: sendPush,
  },
};

export function registerChannel(sender: ChannelSender) {
  senders[sender.kind] = sender;
}

export async function notify(n: NotifyInput): Promise<string | null> {
  try {
    if (n.dedupeKey) {
      const exists = await prisma.notification.findFirst({ where: { dedupeKey: n.dedupeKey } });
      if (exists) return null;
    }
    // Links in phone and WhatsApp alerts open this organization's pages.
    const d = (n.data ?? {}) as { postId?: string; url?: string };
    if (d.url || d.postId) n = { ...n, data: { ...d, url: await orgPath(d.url ?? `/m?post=${encodeURIComponent(d.postId!)}`) } };
    const row = await prisma.notification.create({
      data: { event: n.event, severity: n.severity ?? "info", title: n.title, body: n.body, data: (n.data ?? undefined) as object | undefined, dedupeKey: n.dedupeKey },
    });
    const channels = await prisma.notificationChannel.findMany({ where: { enabled: true, kind: { not: "in_app" } } });
    // Send to every channel at once, so one slow number (WAHA can take 45 s) doesn't hold up the others.
    const targets = channels.filter((ch) => (!ch.events.length || ch.events.includes(n.event)) && senders[ch.kind]);
    const results = await Promise.allSettled(targets.map((ch) => senders[ch.kind]!.send(ch.target, n)));
    const delivered: { kind: string; target: string; status: string; error?: string }[] = results.map((r, i) => ({
      kind: targets[i].kind,
      target: targets[i].label ? `${targets[i].label} (${targets[i].kind === "push" ? "phone" : targets[i].target})` : targets[i].kind === "push" ? "phone" : targets[i].target,
      status: r.status === "fulfilled" ? "sent" : "failed",
      ...(r.status === "rejected" ? { error: (r.reason as Error)?.message ?? String(r.reason) } : {}),
    }));
    if (delivered.length) await prisma.notification.update({ where: { id: row.id }, data: { deliveredChannels: delivered } });
    return row.id;
  } catch (err) {
    // Unique violation on dedupeKey under concurrency = already notified.
    if ((err as { code?: string }).code === "P2002") return null;
    logger.error({ err }, "notification failed");
    return null;
  }
}

/** Sends a test message through one channel and reports the result (used by the dashboard). */
export async function sendTestTo(kind: string, target: string): Promise<{ ok: boolean; message: string }> {
  const sender = senders[kind];
  if (!sender) return { ok: false, message: `No sender for channel kind "${kind}"` };
  try {
    await sender.send(target, { event: "system", title: "Test notification", body: `This is a test from the ${(await currentOrg()).name} social media agent. If you received it, notifications are working.`, data: { url: await orgPath("/m") } });
    return { ok: true, message: "Sent" };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export const NOTIFY_EVENTS: NotifyEvent[] = ["daily_summary", "publish_failed", "token_expiry", "ai_failure", "competitor_report", "weekly_report", "enquiry_trends", "monthly_strategy", "approval_needed", "system"];
