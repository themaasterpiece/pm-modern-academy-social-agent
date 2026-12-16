import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma, prismaBase } from "../lib/db.js";
import { DEFAULT_ORG_ID, withOrg } from "../lib/tenant.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { badRequest, notFound, AppError } from "../lib/errors.js";
import { getSettings } from "../lib/settings.js";
import { safeEqual, sha256 } from "../lib/crypto.js";
import { idParam, parse } from "./_util.js";
import { applyAdmissionCampaign } from "../content/planner.js";

const segment = z.enum(["nursery", "primary", "middle", "secondary", "class11", "all"]);
const campaign = z.object({
  name: z.string().min(2).max(200), academicYear: z.preprocess((v) => typeof v === "string" ? v.trim().replace(/^(\d{4})\s*[-–—/]\s*(?:\d{2})?(\d{2})$/, "$1-$2") : v, z.string().regex(/^\d{4}-\d{2}$/)), segment,
  registrationOpens: z.string().datetime().nullable().optional(), registrationCloses: z.string().datetime().nullable().optional(), testDate: z.string().datetime().nullable().optional(),
  feeInfoApproved: z.string().max(500).nullable().optional(), discountApproved: z.string().max(500).nullable().optional(), scholarshipApproved: z.string().max(500).nullable().optional(),
  ctaText: z.string().max(120).nullable().optional(), ctaLink: z.string().url().nullable().optional().or(z.literal("")), contactPhone: z.string().max(30).nullable().optional(),
  postsPerWeek: z.number().int().min(0).max(21).optional(), active: z.boolean().optional(),
  classes: z.array(z.object({ className: z.string().min(1).max(40), seatsStatus: z.enum(["open", "limited", "closed"]).default("open"), ageCriteria: z.string().max(200).nullable().optional(), notes: z.string().max(500).nullable().optional() })).max(20).optional(),
});
const dt = (s?: string | null) => (s ? new Date(s) : s === null ? null : undefined);

export const CAMPAIGN_PHASES = [
  { phase: "awareness", weeks: 2, focus: "Parent education and school-life content that builds familiarity" },
  { phase: "announcement", weeks: 1, focus: "Admissions open — classes, how to enquire" },
  { phase: "facilities", weeks: 2, focus: "Facility, safety and academic programme highlights" },
  { phase: "visit", weeks: 2, focus: "Campus visit invitations, meet the teachers" },
  { phase: "reminder", weeks: 1, focus: "Friendly reminders and enquiry CTAs (approved dates only)" },
];

export async function admissionRoutes(app: FastifyInstance) {
  app.get("/admissions", { preHandler: requireAuth() }, async () => prisma.admissionCampaign.findMany({ orderBy: { createdAt: "desc" }, include: { classes: true, _count: { select: { posts: true } } } }));
  app.get("/admissions/phases", { preHandler: requireAuth() }, async () => CAMPAIGN_PHASES);

  app.post("/admissions", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(campaign, req.body);
    const c = await prisma.admissionCampaign.create({
      data: {
        name: b.name, academicYear: b.academicYear, segment: b.segment, registrationOpens: dt(b.registrationOpens), registrationCloses: dt(b.registrationCloses), testDate: dt(b.testDate),
        feeInfoApproved: b.feeInfoApproved, discountApproved: b.discountApproved, scholarshipApproved: b.scholarshipApproved, ctaText: b.ctaText, ctaLink: b.ctaLink || null, contactPhone: b.contactPhone,
        postsPerWeek: b.postsPerWeek, phases: CAMPAIGN_PHASES, approved: false,
        classes: { create: (b.classes ?? []).map((c) => ({ className: c.className, seatsStatus: c.seatsStatus, ageCriteria: c.ageCriteria, notes: c.notes })) },
      },
      include: { classes: true },
    });
    await audit({ userId: req.user!.id, action: "admission_campaign.created", entityType: "admission_campaign", entityId: c.id });
    return c;
  });

  app.patch("/admissions/:id", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(campaign.partial(), req.body);
    const { classes, ...rest } = b;
    // Any change to dates/fees/offers/classes removes approval: it must be approved again.
    const sensitive = ["registrationOpens", "registrationCloses", "testDate", "feeInfoApproved", "discountApproved", "scholarshipApproved"].some((k) => k in b) || !!classes;
    const c = await prisma.admissionCampaign.update({
      where: { id },
      data: { ...rest, registrationOpens: dt(b.registrationOpens), registrationCloses: dt(b.registrationCloses), testDate: dt(b.testDate), ctaLink: b.ctaLink === "" ? null : b.ctaLink, ...(sensitive ? { approved: false, approvedAt: null, approvedBy: null } : {}) },
    });
    if (classes) {
      await prisma.admissionClass.deleteMany({ where: { campaignId: id } });
      await prisma.admissionClass.createMany({ data: classes.map((x) => ({ campaignId: id, className: x.className, seatsStatus: x.seatsStatus, ageCriteria: x.ageCriteria, notes: x.notes })) });
    }
    await audit({ userId: req.user!.id, action: "admission_campaign.updated", entityType: "admission_campaign", entityId: id, details: { fields: Object.keys(b), approvalReset: sensitive } });
    await applyAdmissionCampaign();
    return prisma.admissionCampaign.findUnique({ where: { id: c.id }, include: { classes: true } });
  });

  app.post("/admissions/:id/approve", { preHandler: requireAuth("admissions:approve") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ approved: z.boolean() }), req.body);
    const c = await prisma.admissionCampaign.update({ where: { id }, data: { approved: b.approved, approvedAt: b.approved ? new Date() : null, approvedBy: b.approved ? req.user!.email : null } });
    await audit({ userId: req.user!.id, action: b.approved ? "admission_campaign.approved" : "admission_campaign.unapproved", entityType: "admission_campaign", entityId: id });
    await applyAdmissionCampaign();
    return c;
  });

  // Generic campaigns (festivals, events, awareness)
  const camp = z.object({ name: z.string().min(2).max(200), kind: z.enum(["festival", "event", "awareness", "custom"]), description: z.string().max(2000).nullable().optional(), startsAt: z.string().datetime(), endsAt: z.string().datetime(), postsPerWeek: z.number().int().min(0).max(21).optional(), categories: z.array(z.enum(["ACADEMIC", "SCHOOL_LIFE", "PARENT_TRUST", "ADMISSIONS", "PARENT_EDUCATION", "ACHIEVEMENT", "LOCAL", "BRAND"])).optional(), formats: z.array(z.enum(["IMAGE", "CAROUSEL", "REEL", "STORY"])).optional(), active: z.boolean().optional() });
  app.get("/campaigns", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ kind: z.string().optional() }), req.query);
    return prisma.campaign.findMany({ where: q.kind ? { kind: q.kind } : {}, orderBy: { startsAt: "asc" }, include: { _count: { select: { posts: true } } } });
  });
  app.post("/campaigns", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(camp, req.body);
    if (new Date(b.endsAt) < new Date(b.startsAt)) throw badRequest("End must be after start");
    const c = await prisma.campaign.create({ data: { ...b, startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt) } });
    await audit({ userId: req.user!.id, action: "campaign.created", entityType: "campaign", entityId: c.id });
    return c;
  });
  app.patch("/campaigns/:id", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(camp.partial(), req.body);
    const c = await prisma.campaign.update({ where: { id }, data: { ...b, startsAt: b.startsAt ? new Date(b.startsAt) : undefined, endsAt: b.endsAt ? new Date(b.endsAt) : undefined } });
    await audit({ userId: req.user!.id, action: "campaign.updated", entityType: "campaign", entityId: id });
    return c;
  });

  // Enquiries (WhatsApp/phone/walk-in entries, website form webhook)
  const enquiry = z.object({ source: z.enum(["whatsapp", "phone", "website", "walk_in", "facebook", "instagram", "other"]), receivedAt: z.string().datetime().optional(), parentName: z.string().max(100).nullable().optional(), phoneLast4: z.string().regex(/^\d{4}$/).nullable().optional(), classInterest: z.string().max(40).nullable().optional(), postId: z.string().nullable().optional(), trackedLinkCode: z.string().max(20).nullable().optional(), visitBooked: z.boolean().optional(), visitAt: z.string().datetime().nullable().optional(), converted: z.boolean().optional(), notes: z.string().max(1000).nullable().optional() });
  app.get("/enquiries", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ take: z.coerce.number().max(500).default(100) }), req.query);
    return prisma.enquiry.findMany({ orderBy: { receivedAt: "desc" }, take: q.take, include: { post: { select: { id: true, title: true } } } });
  });
  app.post("/enquiries", { preHandler: requireAuth("content:edit") }, async (req) => {
    const b = parse(enquiry, req.body);
    const { phoneLast4, ...rest } = b;
    let postId = b.postId ?? null;
    if (!postId && b.trackedLinkCode) postId = (await prisma.trackedLink.findUnique({ where: { code: b.trackedLinkCode } }))?.postId ?? null;
    const e = await prisma.enquiry.create({ data: { ...rest, postId, phoneMasked: phoneLast4 ? `••••••${phoneLast4}` : null, receivedAt: b.receivedAt ? new Date(b.receivedAt) : new Date(), visitAt: dt(b.visitAt), convertedAt: b.converted ? new Date() : null } });
    await audit({ userId: req.user!.id, action: "enquiry.recorded", entityType: "enquiry", entityId: e.id, details: { source: b.source } });
    return e;
  });
  app.patch("/enquiries/:id", { preHandler: requireAuth("content:edit") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(enquiry.partial(), req.body);
    const { phoneLast4, ...rest } = b;
    const cur = await prisma.enquiry.findUniqueOrThrow({ where: { id } });
    return prisma.enquiry.update({ where: { id }, data: { ...rest, receivedAt: b.receivedAt ? new Date(b.receivedAt) : undefined, visitAt: dt(b.visitAt), ...(phoneLast4 ? { phoneMasked: `••••••${phoneLast4}` } : {}), ...(b.converted && !cur.converted ? { convertedAt: new Date() } : {}) } });
  });
}

/** Public endpoints: tracked redirects (/r/:code) and the website enquiry webhook. */
export async function publicAdmissionRoutes(app: FastifyInstance) {
  app.get("/r/:code", async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().max(20) }), req.params);
    // Public link: find it across organizations, then record the click as its own organization.
    const link = await prismaBase.trackedLink.findUnique({ where: { code } });
    if (!link) throw notFound("Link");
    await withOrg(link.organizationId ?? DEFAULT_ORG_ID, async () => {
    await prisma.trackedLink.update({ where: { id: link.id }, data: { clicks: { increment: 1 } } });
    await prisma.linkClick.create({ data: { linkId: link.id, referrer: (req.headers.referer ?? "").slice(0, 300) || null, uaHash: sha256(`${req.headers["user-agent"] ?? ""}|${req.ip}`).slice(0, 16) } });
    });
    return reply.redirect(link.target, 302);
  });

  app.post("/api/public/enquiry", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    // Each organization has its own webhook token; the token says which organization the enquiry is for.
    const token = req.headers["x-webhook-token"];
    if (typeof token !== "string" || !token) throw new AppError(401, "unauthorised", "Invalid webhook token");
    let orgId: string | null = null;
    for (const o of await prismaBase.organization.findMany({ where: { status: "active" }, select: { id: true } })) {
      const t = await withOrg(o.id, async () => (await getSettings()).enquiryWebhookToken);
      if (t && safeEqual(token, t)) { orgId = o.id; break; }
    }
    if (!orgId) throw new AppError(401, "unauthorised", "Invalid webhook token");
    return withOrg(orgId, async () => {
    // A full phone number may be sent by a website form; only its last 4 digits are ever stored.
    const b = parse(z.object({ parentName: z.string().max(100).optional(), phone: z.string().max(30).optional(), phoneLast4: z.string().regex(/^\d{4}$/).optional(), classInterest: z.string().max(40).optional(), ref: z.string().max(20).optional(), notes: z.string().max(1000).optional(), source: z.string().max(30).optional() }), req.body);
    const last4 = b.phoneLast4 ?? (b.phone ? b.phone.replace(/\D/g, "").slice(-4) : "");
    const link = b.ref ? await prisma.trackedLink.findUnique({ where: { code: b.ref } }) : null;
    const e = await prisma.enquiry.create({ data: { source: "website", parentName: b.parentName, phoneMasked: last4.length === 4 ? `••••••${last4}` : null, classInterest: b.classInterest, trackedLinkCode: b.ref, postId: link?.postId, notes: b.notes } });
    return { ok: true, id: e.id };
    });
  });
}
