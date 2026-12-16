import { orgPath } from "../lib/orgInfo.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { extendSession, requireAuth } from "../auth/session.js";
import { vapidKeys } from "../notify/push.js";
import { wahaConfigured } from "../notify/waha.js";
import { NOTIFY_EVENTS, sendTestTo } from "../notify/index.js";
import { emailConfigured } from "../notify/email.js";
import { badRequest } from "../lib/errors.js";
import { idParam, parse } from "./_util.js";

const channelBody = z.object({
  kind: z.enum(["email", "whatsapp"]),
  target: z.string().trim().min(3).max(200),
  events: z.array(z.enum(NOTIFY_EVENTS as [string, ...string[]])).default([]),
  enabled: z.boolean().default(true),
  label: z.string().trim().max(60).nullish(),
});

/** "9199559199", "91 99555 99199" and "+91-9199559199" all become "+919199559199". */
export function normalizePhone(raw: string): string {
  const d = raw.replace(/[^\d+]/g, "").replace(/^\+/, "");
  if (/^\d{10}$/.test(d)) return `+91${d}`;
  if (/^0\d{10}$/.test(d)) return `+91${d.slice(1)}`;
  return `+${d}`;
}

function validateTarget(kind: string, target: string) {
  if (kind === "email" && !z.string().email().safeParse(target).success) throw badRequest("Enter a valid email address");
  if (kind === "whatsapp" && !/^\+?[1-9]\d{9,14}$/.test(target.replace(/[\s-]/g, ""))) throw badRequest("Enter a phone number with country code, e.g. +91XXXXXXXXXX");
}

/** Push subscriptions are stored as JSON; show "Phone (Chrome, added 14 Dec)" instead. */
function phoneLabel(target: string): string {
  try {
    const t = JSON.parse(target) as { endpoint: string; label?: string };
    return t.label ?? `Phone (${new URL(t.endpoint).hostname})`;
  } catch { return "Phone"; }
}

const PUSH_EVENTS = ["approval_needed", "publish_failed", "token_expiry"];

export async function notificationRoutes(app: FastifyInstance) {
  /** Phone approval app: public key for the browser's push subscription. */
  app.get("/push/key", { preHandler: requireAuth() }, async () => ({ publicKey: (await vapidKeys()).publicKey }));

  /**
   * Registers this phone for approval alerts and keeps it signed in for 90 days, so a tap on an alert opens
   * the approval screen directly. Only people who can approve posts can register.
   */
  app.post("/push/subscribe", { preHandler: requireAuth("content:approve") }, async (req, reply) => {
    const b = parse(z.object({
      subscription: z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }),
      label: z.string().max(80).optional(),
    }), req.body);
    const label = `${b.label ?? "Phone"} · ${req.user!.name}`;
    const target = JSON.stringify({ endpoint: b.subscription.endpoint, keys: b.subscription.keys, label, userId: req.user!.id });
    await prisma.notificationChannel.deleteMany({ where: { kind: "push", target: { contains: JSON.stringify(b.subscription.endpoint) } } });
    await prisma.notificationChannel.create({ data: { kind: "push", target, events: PUSH_EVENTS, enabled: true } });
    await extendSession(req, reply, 90);
    await audit({ userId: req.user!.id, action: "push.subscribed", details: { label } });
    return { ok: true };
  });

  app.post("/push/unsubscribe", { preHandler: requireAuth() }, async (req) => {
    const b = parse(z.object({ endpoint: z.string().url().max(1000) }), req.body);
    const r = await prisma.notificationChannel.deleteMany({ where: { kind: "push", target: { contains: JSON.stringify(b.endpoint) } } });
    return { removed: r.count };
  });

  /** Sends a test alert to this phone. */
  app.post("/push/test", { preHandler: requireAuth() }, async (req) => {
    const b = parse(z.object({ endpoint: z.string().url().max(1000) }), req.body);
    const ch = await prisma.notificationChannel.findFirst({ where: { kind: "push", target: { contains: JSON.stringify(b.endpoint) } } });
    if (!ch) throw badRequest("This phone is not registered for alerts yet");
    const { sendPush } = await import("../notify/push.js");
    await sendPush(ch.target, { event: "system", title: "Alerts are working ✅", body: "You'll get a notification like this when a post is ready for approval.", data: { url: await orgPath("/m") } });
    return { ok: true };
  });

  app.get("/notifications", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ unread: z.coerce.boolean().optional(), severity: z.enum(["info", "warning", "critical"]).optional(), limit: z.coerce.number().int().min(1).max(200).default(50), before: z.string().datetime({ offset: true }).optional() }), req.query);
    const where = { ...(q.unread ? { readAt: null } : {}), ...(q.severity ? { severity: q.severity } : {}), ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) };
    const [items, unread] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: "desc" }, take: q.limit }),
      prisma.notification.count({ where: { readAt: null } }),
    ]);
    return { items, unread };
  });

  app.post("/notifications/:id/read", { preHandler: requireAuth() }, async (req) => {
    const { id } = parse(idParam, req.params);
    return prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
  });

  app.post("/notifications/read-all", { preHandler: requireAuth() }, async () => {
    const r = await prisma.notification.updateMany({ where: { readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  });

  app.get("/notification-channels", { preHandler: requireAuth("settings:edit") }, async () => ({
    channels: (await prisma.notificationChannel.findMany({ orderBy: { createdAt: "asc" } })).map((c) => (c.kind === "push" ? { ...c, target: phoneLabel(c.target) } : c)),
    events: NOTIFY_EVENTS,
    emailConfigured: emailConfigured(),
    whatsappConfigured: wahaConfigured(),
  }));

  app.post("/notification-channels", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const b = parse(channelBody, req.body);
    if (b.kind === "whatsapp") b.target = normalizePhone(b.target);
    validateTarget(b.kind, b.target);
    if (b.kind === "whatsapp" && (await prisma.notificationChannel.findFirst({ where: { kind: "whatsapp", target: b.target } }))) throw badRequest("That number is already on the list");
    const ch = await prisma.notificationChannel.create({ data: b });
    await audit({ userId: req.user!.id, action: "notification_channel.created", entityType: "notification_channel", entityId: ch.id, details: { kind: b.kind } });
    return ch;
  });

  app.patch("/notification-channels/:id", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(channelBody.partial(), req.body);
    const existing = await prisma.notificationChannel.findUniqueOrThrow({ where: { id } });
    if (b.target && (b.kind ?? existing.kind) === "whatsapp") b.target = normalizePhone(b.target);
    validateTarget(b.kind ?? existing.kind, b.target ?? existing.target);
    const ch = await prisma.notificationChannel.update({ where: { id }, data: b });
    await audit({ userId: req.user!.id, action: "notification_channel.updated", entityType: "notification_channel", entityId: id });
    return ch;
  });

  app.delete("/notification-channels/:id", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await prisma.notificationChannel.delete({ where: { id } });
    await audit({ userId: req.user!.id, action: "notification_channel.deleted", entityType: "notification_channel", entityId: id });
    return { ok: true };
  });

  app.post("/notification-channels/:id/test", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const ch = await prisma.notificationChannel.findUniqueOrThrow({ where: { id } });
    return sendTestTo(ch.kind, ch.target);
  });
}
