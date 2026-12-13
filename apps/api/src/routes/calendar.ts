import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../auth/session.js";
import { audit } from "../lib/audit.js";
import { planAhead, monthlyStrategy, effectiveMix } from "../content/planner.js";
import { mediaDto } from "./media.js";
import { parse } from "./_util.js";

export async function calendarRoutes(app: FastifyInstance) {
  app.get("/", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ from: z.string().datetime(), to: z.string().datetime() }), req.query);
    const from = new Date(q.from), to = new Date(q.to);
    const posts = await prisma.contentPost.findMany({
      where: { scheduledAt: { gte: from, lte: to }, status: { notIn: ["CANCELLED"] } },
      orderBy: { scheduledAt: "asc" },
      include: { media: { where: { role: { in: ["final", "cover"] } }, include: { media: true }, orderBy: { position: "asc" }, take: 2 }, publishingJobs: { select: { platform: true, status: true, permalink: true } } },
    });
    const festivals = await prisma.campaign.findMany({ where: { kind: "festival", active: true, startsAt: { gte: new Date(from.getTime() - 86400_000), lte: to } } });
    return { posts: posts.map((p) => ({ ...p, media: p.media.map((m) => ({ ...m, media: mediaDto(m.media) })) })), festivals };
  });

  app.get("/month/:month", { preHandler: requireAuth() }, async (req) => {
    const { month } = parse(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }), req.params);
    const cal = await prisma.contentCalendar.findUnique({ where: { month } });
    const counts = cal ? await prisma.calendarSlot.groupBy({ by: ["category"], where: { calendarId: cal.id }, _count: true }) : [];
    return { calendar: cal, categoryCounts: counts, mix: await effectiveMix(new Date(`${month}-15T00:00:00+05:30`)) };
  });

  app.post("/plan", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({ days: z.number().int().min(1).max(62).optional() }), req.body);
    const r = await planAhead(b.days);
    await audit({ userId: req.user!.id, action: "calendar.planned", details: r });
    return r;
  });

  app.post("/strategy", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }), req.body);
    return monthlyStrategy(b.month);
  });
}
