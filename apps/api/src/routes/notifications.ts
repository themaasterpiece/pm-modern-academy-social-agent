import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { NOTIFY_EVENTS, sendTestTo } from "../notify/index.js";
import { emailConfigured } from "../notify/email.js";
import { badRequest } from "../lib/errors.js";
import { idParam, parse } from "./_util.js";

const channelBody = z.object({
  kind: z.enum(["email", "whatsapp"]),
  target: z.string().trim().min(3).max(200),
  events: z.array(z.enum(NOTIFY_EVENTS as [string, ...string[]])).default([]),
  enabled: z.boolean().default(true),
});

function validateTarget(kind: string, target: string) {
  if (kind === "email" && !z.string().email().safeParse(target).success) throw badRequest("Enter a valid email address");
  if (kind === "whatsapp" && !/^\+?[1-9]\d{9,14}$/.test(target.replace(/[\s-]/g, ""))) throw badRequest("Enter a phone number with country code, e.g. +91XXXXXXXXXX");
}

export async function notificationRoutes(app: FastifyInstance) {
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
    channels: await prisma.notificationChannel.findMany({ orderBy: { createdAt: "asc" } }),
    events: NOTIFY_EVENTS,
    emailConfigured: emailConfigured(),
    whatsappConfigured: false,
  }));

  app.post("/notification-channels", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const b = parse(channelBody, req.body);
    validateTarget(b.kind, b.target);
    const ch = await prisma.notificationChannel.create({ data: b });
    await audit({ userId: req.user!.id, action: "notification_channel.created", entityType: "notification_channel", entityId: ch.id, details: { kind: b.kind } });
    return ch;
  });

  app.patch("/notification-channels/:id", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(channelBody.partial(), req.body);
    const existing = await prisma.notificationChannel.findUniqueOrThrow({ where: { id } });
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
