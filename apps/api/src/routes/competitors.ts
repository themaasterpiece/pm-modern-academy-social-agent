import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { competitorSummary } from "../research/competitors.js";
import { lookupCompetitor } from "../research/lookup.js";
import { briefStats, buildDesignBrief, getDesignBrief } from "../research/media.js";
import { enqueueSystem } from "../jobs/queues.js";
import { idParam, parse } from "./_util.js";
import { badRequest } from "../lib/errors.js";

const body = z.object({
  name: z.string().min(2).max(200), locality: z.string().max(200).nullable().optional(), address: z.string().max(500).nullable().optional(), distanceKm: z.number().min(0).max(200).nullable().optional(),
  website: z.string().url().nullable().optional().or(z.literal("")), facebookUrl: z.string().url().nullable().optional().or(z.literal("")), instagramUrl: z.string().url().nullable().optional().or(z.literal("")),
  instagramUsername: z.string().max(60).nullable().optional(), cbseAffiliation: z.string().max(200).nullable().optional(), affiliationVerified: z.boolean().optional(), classesOffered: z.string().max(200).nullable().optional(),
  facilities: z.array(z.string().max(200)).optional(), admissionCampaigns: z.string().max(2000).nullable().optional(), contentThemes: z.array(z.string().max(200)).optional(), postingFrequency: z.string().max(200).nullable().optional(),
  engagementNotes: z.string().max(1000).nullable().optional(), brandingStyle: z.string().max(1000).nullable().optional(), usps: z.array(z.string().max(300)).optional(), strengths: z.array(z.string().max(300)).optional(),
  weaknesses: z.array(z.string().max(300)).optional(), opportunities: z.array(z.string().max(300)).optional(), unavailable: z.array(z.string().max(60)).optional(), dataQuality: z.enum(["verified", "partial", "unverified"]).optional(), active: z.boolean().optional(),
  sources: z.array(z.object({ url: z.string().url(), title: z.string().optional(), accessedAt: z.string().optional() })).optional(),
});

export async function competitorRoutes(app: FastifyInstance) {
  app.get("/", { preHandler: requireAuth() }, async () => prisma.competitor.findMany({ where: { active: true }, orderBy: [{ distanceKm: "asc" }, { name: "asc" }], include: { _count: { select: { observations: true } } } }));
  app.get("/summary", { preHandler: requireAuth() }, async () => competitorSummary());
  /** Fills in the other details from a name, Instagram handle, CBSE affiliation number, website or Facebook page. */
  app.post("/lookup", { preHandler: requireAuth("competitors:edit") }, async (req) => {
    const b = parse(z.object({ name: z.string().max(200).optional(), instagramUsername: z.string().max(200).optional(), affiliation: z.string().max(20).optional(), website: z.string().max(300).optional(), facebookUrl: z.string().max(300).optional() }), req.body);
    if (!b.name?.trim() && !b.instagramUsername?.trim() && !b.affiliation?.trim() && !b.website?.trim()) throw badRequest("Type the school name, its Instagram handle or its CBSE affiliation number");
    return lookupCompetitor(b);
  });
  /** The design benchmark built from competitors' analysed posts. */
  app.get("/design-brief", { preHandler: requireAuth() }, async () => getDesignBrief());
  app.post("/design-brief", { preHandler: requireAuth("competitors:edit") }, async () => {
    const b = await buildDesignBrief();
    if (!b) throw badRequest("Not enough analysed competitor posts yet (needs at least 3). Use 'Read their posts' first.");
    return b;
  });
  app.get("/:id/posts", { preHandler: requireAuth() }, async (req) => {
    const { id } = parse(idParam, req.params);
    const posts = await prisma.competitorPost.findMany({ where: { competitorId: id }, orderBy: { postedAt: "desc" }, take: 60, include: { competitor: { select: { name: true } } } });
    return { posts: posts.map(({ competitor: _c, ...p }) => p), stats: posts.length ? briefStats(posts.filter((p) => p.analyzedAt)) : null };
  });
  app.post("/:id/research", { preHandler: requireAuth("competitors:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await prisma.competitor.findUniqueOrThrow({ where: { id } });
    await enqueueSystem("competitor_media", { competitorId: id });
    await audit({ userId: req.user!.id, action: "competitor.media_research_requested", entityType: "competitor", entityId: id });
    return { queued: true };
  });
  app.get("/:id", { preHandler: requireAuth() }, async (req) => prisma.competitor.findUniqueOrThrow({ where: { id: parse(idParam, req.params).id }, include: { observations: { orderBy: { observedAt: "desc" }, take: 50 } } }));
  app.post("/", { preHandler: requireAuth("competitors:edit") }, async (req) => {
    const b = parse(body, req.body);
    // Adding a school that was removed earlier brings it back with the new details.
    const old = await prisma.competitor.findFirst({ where: { name: b.name, active: false } });
    if (old) {
      const c = await prisma.competitor.update({ where: { id: old.id }, data: { ...b, active: true, website: b.website || null, facebookUrl: b.facebookUrl || null, instagramUrl: b.instagramUrl || null } });
      await enqueueSystem("competitor_media", { competitorId: c.id });
      return c;
    }
    const c = await prisma.competitor.create({ data: { ...b, website: b.website || null, facebookUrl: b.facebookUrl || null, instagramUrl: b.instagramUrl || null, instagramUsername: b.instagramUsername ?? b.instagramUrl?.match(/instagram\.com\/([^/?#]+)/)?.[1] ?? null } });
    await audit({ userId: req.user!.id, action: "competitor.created", entityType: "competitor", entityId: c.id });
    if (c.instagramUsername || c.facebookUrl || c.website) await enqueueSystem("competitor_media", { competitorId: c.id });
    return c;
  });
  app.patch("/:id", { preHandler: requireAuth("competitors:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(body.partial(), req.body);
    const c = await prisma.competitor.update({ where: { id }, data: { ...b, ...(b.website !== undefined ? { website: b.website || null } : {}), ...(b.facebookUrl !== undefined ? { facebookUrl: b.facebookUrl || null } : {}), ...(b.instagramUrl !== undefined ? { instagramUrl: b.instagramUrl || null } : {}) } });
    await audit({ userId: req.user!.id, action: "competitor.updated", entityType: "competitor", entityId: id });
    return c;
  });
  /** Removes a school from tracking. Kept as inactive (so weekly discovery doesn't add it back); its analysed posts are deleted. */
  app.delete("/:id", { preHandler: requireAuth("competitors:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const c = await prisma.competitor.findUniqueOrThrow({ where: { id } });
    await prisma.competitorPost.deleteMany({ where: { competitorId: id } });
    await prisma.competitor.update({ where: { id }, data: { active: false } });
    await audit({ userId: req.user!.id, action: "competitor.deleted", entityType: "competitor", entityId: id, details: { name: c.name } });
    await buildDesignBrief().catch(() => null);
    return { ok: true };
  });
  app.post("/:id/observations", { preHandler: requireAuth("competitors:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ kind: z.enum(["note", "campaign", "messaging_change", "metrics"]).default("note"), summary: z.string().min(2).max(2000), sourceUrl: z.string().url().optional() }), req.body);
    return prisma.competitorObservation.create({ data: { competitorId: id, ...b } });
  });
  app.post("/refresh", { preHandler: requireAuth("competitors:edit") }, async (req) => {
    await enqueueSystem("competitor_refresh");
    await audit({ userId: req.user!.id, action: "competitor.refresh_requested" });
    return { queued: true };
  });
}
