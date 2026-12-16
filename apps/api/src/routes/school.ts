import { mediaDto } from "./media.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { idParam, optionalNullableString, parse } from "./_util.js";
import { currentOrgId } from "../lib/tenant.js";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export async function schoolRoutes(app: FastifyInstance) {
  app.get("/school", { preHandler: requireAuth() }, async () => prisma.schoolProfile.findFirst());
  app.put("/school", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const b = parse(z.object({
      name: z.string().min(2).max(120), shortName: optionalNullableString, board: z.string().max(40).optional(), affiliationNo: optionalNullableString, schoolType: optionalNullableString,
      address: optionalNullableString, locality: optionalNullableString, city: z.string().max(60).optional(), state: z.string().max(60).optional(), pinCode: z.string().regex(/^\d{6}$/).optional(),
      fbLocationId: optionalNullableString, latitude: z.number().nullable().optional(), longitude: z.number().nullable().optional(),
      phone: optionalNullableString, whatsapp: optionalNullableString, email: z.string().email().nullable().optional().or(z.literal("")), website: z.string().url().nullable().optional().or(z.literal("")),
      classesOffered: optionalNullableString, facilities: z.array(z.string().max(200)).max(50).optional(), usps: z.array(z.string().max(200)).max(30).optional(),
      vision: optionalNullableString, mission: optionalNullableString, principalName: optionalNullableString, principalMessage: optionalNullableString, audienceNotes: optionalNullableString,
    }), req.body);
    const data = { ...b, email: b.email || null, website: b.website || null };
    const school = await prisma.schoolProfile.update({ where: { organizationId: currentOrgId() }, data });
    await audit({ userId: req.user!.id, action: "school.updated", entityType: "school", entityId: "school", details: data });
    return school;
  });

  app.get("/brand", { preHandler: requireAuth() }, async () => {
    const brand = await prisma.brandKit.findFirst();
    const logo = brand?.logoAssetId ? await prisma.mediaAsset.findUnique({ where: { id: brand.logoAssetId } }) : null;
    const assets = await prisma.brandAsset.findMany({ include: { media: true } });
    return { ...brand, logo: logo ? mediaDto(logo) : null, assets: assets.map((a) => ({ ...a, media: mediaDto(a.media) })) };
  });
  app.put("/brand", { preHandler: requireAuth("settings:edit") }, async (req) => {
    const b = parse(z.object({
      primaryColor: color, secondaryColor: color, accentColor: color, backgroundColor: color, textColor: color,
      headingFont: z.string().max(60).optional(), bodyFont: z.string().max(60).optional(), hindiFont: z.string().max(60).optional(),
      logoAssetId: z.string().nullable().optional(), tagline: optionalNullableString, voiceTone: z.string().max(1000).optional(),
      doList: z.array(z.string().max(200)).max(20).optional(), dontList: z.array(z.string().max(200)).max(20).optional(), footerText: optionalNullableString, emojiPolicy: z.string().max(100).optional(),
    }), req.body);
    const brand = await prisma.brandKit.update({ where: { organizationId: currentOrgId() }, data: b });
    await audit({ userId: req.user!.id, action: "brand.updated", entityType: "brand", entityId: "brand", details: b });
    return brand;
  });

  const fact = z.object({ category: z.enum(["result", "achievement", "facility", "fee", "testimonial", "contact", "other"]), title: z.string().min(1).max(200), statement: z.string().min(1).max(2000), source: optionalNullableString, validUntil: z.string().datetime().nullable().optional(), active: z.boolean().optional() });
  app.get("/facts", { preHandler: requireAuth() }, async () => prisma.approvedFact.findMany({ orderBy: { createdAt: "desc" } }));
  app.post("/facts", { preHandler: requireAuth("admissions:approve") }, async (req) => {
    const b = parse(fact, req.body);
    const f = await prisma.approvedFact.create({ data: { ...b, validUntil: b.validUntil ? new Date(b.validUntil) : null, approvedBy: req.user!.email } });
    await audit({ userId: req.user!.id, action: "fact.approved", entityType: "fact", entityId: f.id, details: b });
    return f;
  });
  app.patch("/facts/:id", { preHandler: requireAuth("admissions:approve") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(fact.partial(), req.body);
    const f = await prisma.approvedFact.update({ where: { id }, data: { ...b, validUntil: b.validUntil ? new Date(b.validUntil) : b.validUntil === null ? null : undefined } });
    await audit({ userId: req.user!.id, action: "fact.updated", entityType: "fact", entityId: id, details: b });
    return f;
  });
  app.delete("/facts/:id", { preHandler: requireAuth("admissions:approve") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await prisma.approvedFact.update({ where: { id }, data: { active: false } });
    await audit({ userId: req.user!.id, action: "fact.deactivated", entityType: "fact", entityId: id });
    return { ok: true };
  });
}
