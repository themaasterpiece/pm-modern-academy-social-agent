import type { FastifyInstance } from "fastify";
import { z } from "zod";
import sharp from "sharp";
import { env } from "../config/env.js";
import { prisma, prismaBase } from "../lib/db.js";
import { AppError, badRequest } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { randomToken, sha256 } from "../lib/crypto.js";
import { readMedia } from "../lib/storage.js";
import { createSession } from "../auth/session.js";
import { hashPassword, passwordProblems, verifyPassword } from "../auth/password.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import { forgetOrg, requireSuperAdmin, RESERVED_SLUGS, SLUG_RE } from "../auth/org.js";
import { DEFAULT_ORG_ID, withOrg } from "../lib/tenant.js";
import { seedOrganization } from "../bootstrap.js";
import { idParam, parse } from "./_util.js";
import type { Organization } from "../generated/prisma/client.js";
import { daysLeft, expiryDate, expiryFromDate, isExpired } from "../lib/orgExpiry.js";

const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-03-31");

const INVITE_DAYS = 7;
const base = () => env.APP_BASE_URL.replace(/\/$/, "");
export const orgUrl = (slug: string, path = "") => `${base()}/${slug}${path}`;

/** Turns "St. Xavier's School, Patna" into "st-xaviers-school-patna". */
export function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");
}

async function branding(org: Organization) {
  return withOrg(org.id, async () => {
    const [school, brand] = await Promise.all([prisma.schoolProfile.findFirst(), prisma.brandKit.findFirst()]);
    return {
      slug: org.slug, name: school?.name || org.name, shortName: school?.shortName ?? null, status: org.status,
      primaryColor: brand?.primaryColor ?? null,
      logoUrl: brand?.logoAssetId ? `/api/org/logo?org=${org.slug}&v=${brand.logoAssetId.slice(-8)}` : null,
    };
  });
}

/** Public: what a sign-in page and the browser tab need (name, logo), plus invite acceptance. */
export async function orgPublicRoutes(app: FastifyInstance) {
  app.get("/branding", async (req) => {
    if (!req.org) throw new AppError(404, "org_not_found", "This organization does not exist");
    return branding(req.org);
  });

  /** The organization's logo as a square PNG (browser tab icon). */
  app.get("/logo", async (req, reply) => {
    const q = parse(z.object({ size: z.coerce.number().int().min(16).max(512).default(128) }).passthrough(), req.query);
    if (!req.org) throw new AppError(404, "org_not_found", "This organization does not exist");
    const brand = await prisma.brandKit.findFirst();
    const asset = brand?.logoAssetId ? await prisma.mediaAsset.findFirst({ where: { id: brand.logoAssetId } }) : null;
    if (!asset) throw new AppError(404, "not_found", "No logo");
    const png = await sharp(await readMedia(asset)).resize(q.size, q.size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    return reply.header("cache-control", "public, max-age=3600").type("image/png").send(png);
  });

  /** Phone approval app (PWA) manifest for this organization: its name, its logo, and its own /<slug>/m start page. */
  app.get("/manifest", async (req, reply) => {
    if (!req.org) throw new AppError(404, "org_not_found", "This organization does not exist");
    const b = await branding(req.org);
    const icon = (size: number) => b.logoUrl ? { src: `/api/org/logo?org=${b.slug}&size=${size}`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" } : { src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose: "any maskable" };
    return reply.header("cache-control", "no-cache").type("application/manifest+json").send({
      name: `${b.name} · Approvals`, short_name: (b.shortName || b.name).slice(0, 12), description: `Approve ${b.name} social media posts from your phone.`,
      id: `/${b.slug}/m`, start_url: `/${b.slug}/m`, scope: "/", display: "standalone", orientation: "portrait",
      background_color: "#0B3D91", theme_color: b.primaryColor || "#0B3D91", icons: [icon(192), icon(512)],
    });
  });

  app.get("/invites/:token", async (req) => {
    const { token } = parse(z.object({ token: z.string().min(20).max(100) }), req.params);
    const inv = await prismaBase.invite.findUnique({ where: { tokenHash: sha256(token) }, include: { organization: true } });
    if (!inv || inv.usedAt || inv.expiresAt < new Date()) return { valid: false };
    const existing = inv.email ? await prismaBase.user.findUnique({ where: { email: inv.email }, select: { id: true } }) : null;
    return { valid: true, email: inv.email, role: inv.role, hasAccount: !!existing, org: await branding(inv.organization) };
  });

  /**
   * Accepts an invite: creates the account (or, for an existing account, checks its password) and adds it to the
   * organization with the invited role. Signs the person in.
   */
  app.post("/invites/:token/accept", { config: { rateLimit: { max: 10, timeWindow: "5 minutes" } } }, async (req, reply) => {
    const { token } = parse(z.object({ token: z.string().min(20).max(100) }), req.params);
    const b = parse(z.object({ name: z.string().trim().min(2).max(120).optional(), email: z.string().email(), password: z.string().min(1).max(200) }), req.body);
    const inv = await prismaBase.invite.findUnique({ where: { tokenHash: sha256(token) }, include: { organization: true } });
    if (!inv || inv.usedAt || inv.expiresAt < new Date()) throw new AppError(410, "invite_invalid", "This invite link has expired or was already used. Ask for a new one.");
    const email = b.email.toLowerCase();
    if (inv.email && inv.email !== email) throw badRequest(`This invite is for ${inv.email}.`);

    let user = await prismaBase.user.findUnique({ where: { email } });
    if (user) {
      if (!user.active || !(await verifyPassword(user.passwordHash, b.password))) throw new AppError(401, "invalid_credentials", "This email already has an account. Enter that account's password.");
    } else {
      const problem = passwordProblems(b.password);
      if (problem) throw new AppError(400, "weak_password", problem);
      if (!b.name) throw badRequest("Please enter your name");
      user = await prismaBase.user.create({ data: { email, name: b.name, role: inv.role, passwordHash: await hashPassword(b.password) } });
    }
    await prismaBase.membership.upsert({
      where: { userId_organizationId: { userId: user.id, organizationId: inv.organizationId } },
      create: { userId: user.id, organizationId: inv.organizationId, role: inv.role },
      update: { role: inv.role, active: true },
    });
    await prismaBase.invite.update({ where: { id: inv.id }, data: { usedAt: new Date() } });
    await withOrg(inv.organizationId, () => audit({ userId: user!.id, action: "org.invite_accepted", details: { role: inv.role }, ip: req.ip }));
    const { csrfToken } = await createSession(req, reply, user);
    await prismaBase.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const org = inv.organization;
    return {
      user: { id: user.id, email: user.email, name: user.name, role: inv.role, isSuperAdmin: user.isSuperAdmin },
      org: { id: org.id, slug: org.slug, name: org.name, status: org.status }, csrfToken, permissions: ROLE_PERMISSIONS[inv.role],
    };
  });
}

const createOrgBody = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().toLowerCase().max(50).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  aiDailyLimit: z.number().int().min(0).max(100000).nullable().optional(),
  adminEmail: z.string().email().optional(),
  /** Last day of the paid period (India time); empty or null = never expires. */
  expiresAt: dateField.nullable().optional(),
});

async function orgRow(o: Organization) {
  const [members, owners, accounts, posts, invite, proReq] = await Promise.all([
    prismaBase.membership.count({ where: { organizationId: o.id, active: true } }),
    prismaBase.membership.findMany({ where: { organizationId: o.id, active: true, role: "OWNER" }, include: { user: { select: { email: true, name: true } } } }),
    prismaBase.socialAccount.findMany({ where: { organizationId: o.id, active: true }, select: { platform: true, name: true, status: true } }),
    prismaBase.contentPost.count({ where: { organizationId: o.id, status: "PUBLISHED" } }),
    prismaBase.invite.findFirst({ where: { organizationId: o.id, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, select: { email: true, expiresAt: true, role: true } }),
    prismaBase.systemSetting.findFirst({ where: { key: `proRequest:${o.id}` } }),
  ]);
  return {
    id: o.id, slug: o.slug, name: o.name, status: o.status, isDefault: o.isDefault, aiDailyLimit: o.aiDailyLimit, createdAt: o.createdAt,
    expiresAt: expiryDate(o.expiresAt), expired: isExpired(o), daysLeft: o.expiresAt ? daysLeft(o.expiresAt) : null,
    plan: o.plan, proPriceMonthly: o.proPriceMonthly, proUntil: expiryDate(o.proUntil), proActive: o.plan === "pro" && (!o.proUntil || o.proUntil > new Date()) && !isExpired(o), proDaysLeft: o.proUntil ? daysLeft(o.proUntil) : null, proRequestedAt: o.plan === "pro" ? null : ((proReq?.value as { at?: string } | null)?.at ?? null),
    url: orgUrl(o.slug), members, owners: owners.map((m) => m.user), accounts, publishedPosts: posts, pendingInvite: invite,
  };
}

async function newInvite(orgId: string, slug: string, createdBy: string, email?: string | null, role: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER" | "UPLOADER" = "OWNER") {
  const token = randomToken(24);
  await prismaBase.invite.create({ data: { organizationId: orgId, tokenHash: sha256(token), email: email?.toLowerCase() ?? null, role, createdBy, expiresAt: new Date(Date.now() + INVITE_DAYS * 86400_000) } });
  return { url: orgUrl(slug, `/invite/${token}`), expiresInDays: INVITE_DAYS };
}

/** Super admin: create and manage organizations. */
export async function adminRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireSuperAdmin());

  app.get("/orgs", async () => {
    const orgs = await prismaBase.organization.findMany({ where: { status: { not: "archived" } }, orderBy: { createdAt: "asc" } });
    return Promise.all(orgs.map(orgRow));
  });

  app.post("/orgs", async (req) => {
    const b = parse(createOrgBody, req.body);
    const slug = b.slug || slugify(b.name);
    if (!SLUG_RE.test(slug) || slug.length < 3) throw badRequest("The web address must be 3–50 letters, numbers or dashes");
    if (RESERVED_SLUGS.has(slug)) throw badRequest(`"${slug}" is reserved. Choose another web address.`);
    if (await prismaBase.organization.findUnique({ where: { slug } })) throw new AppError(409, "slug_taken", `"${slug}" is already used by another organization`);
    const org = await prismaBase.organization.create({ data: { slug, name: b.name, ...(b.aiDailyLimit !== undefined ? { aiDailyLimit: b.aiDailyLimit } : {}), ...(b.expiresAt ? { expiresAt: expiryFromDate(b.expiresAt) } : {}) } });
    forgetOrg(slug);
    await withOrg(org.id, () => seedOrganization({ name: b.name, city: b.city, state: b.state, notifyEmail: b.adminEmail ?? null }));
    const invite = await newInvite(org.id, slug, req.sessionUser!.id, b.adminEmail);
    await audit({ userId: req.sessionUser!.id, action: "org.created", entityType: "organization", entityId: org.id, details: { slug, name: b.name } });
    return { org: await orgRow(org), invite };
  });

  app.patch("/orgs/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(2).max(120).optional(), status: z.enum(["active", "suspended", "archived"]).optional(), aiDailyLimit: z.number().int().min(0).max(100000).nullable().optional(), expiresAt: dateField.nullable().optional(),
      plan: z.enum(["basic", "pro"]).optional(), proPriceMonthly: z.number().min(0).max(1_000_000).nullable().optional(), proUntil: dateField.nullable().optional() }), req.body);
    const org = await prismaBase.organization.findUnique({ where: { id } });
    if (!org || org.status === "archived") throw new AppError(404, "not_found", "Organization not found");
    if (org.id === DEFAULT_ORG_ID && b.status && b.status !== "active") throw badRequest("The main organization cannot be paused or archived");
    if (org.id === DEFAULT_ORG_ID && b.expiresAt) throw badRequest("The main organization does not expire");
    // Pro is a separate paid subscription with its own end date, which can't run past the organization's own paid period.
    const nextPlan = b.plan ?? org.plan;
    const nextProUntil = b.proUntil !== undefined ? (b.proUntil ? expiryFromDate(b.proUntil) : null) : org.proUntil;
    const nextExpiry = b.expiresAt !== undefined ? (b.expiresAt ? expiryFromDate(b.expiresAt) : null) : org.expiresAt;
    if (nextPlan === "pro" && org.id !== DEFAULT_ORG_ID && !nextProUntil) throw badRequest("Set the date Pro is paid until");
    if (nextPlan === "pro" && nextProUntil && nextExpiry && nextProUntil > nextExpiry) throw badRequest("Pro can't be paid beyond the organization's own paid-until date. Extend that first.");
    if (b.proUntil !== undefined && (nextProUntil?.getTime() ?? null) !== (org.proUntil?.getTime() ?? null)) await prismaBase.systemSetting.deleteMany({ where: { key: `proNotice:${org.id}` } });
    if (b.plan === "pro") await prismaBase.systemSetting.deleteMany({ where: { key: `proRequest:${org.id}` } });
        const { expiresAt, proUntil, ...rest } = b;
    const data: Record<string, unknown> = { ...rest };
    if (proUntil !== undefined) data.proUntil = proUntil ? expiryFromDate(proUntil) : null;
    if (expiresAt !== undefined) {
      const next = expiresAt ? expiryFromDate(expiresAt) : null;
      // A new date (renewal) starts the reminders again.
      if ((next?.getTime() ?? null) !== (org.expiresAt?.getTime() ?? null)) Object.assign(data, { expiresAt: next, expiryNotice30At: null, expiryNotice15At: null, expiryNoticeEndAt: null });
    }
    const row = await prismaBase.organization.update({ where: { id }, data });
    forgetOrg(org.slug);
    // Paused or archived organizations stop posting: the dispatcher only serves active ones.
    await audit({ userId: req.sessionUser!.id, action: "org.updated", entityType: "organization", entityId: id, details: b });
    return orgRow(row);
  });

  /**
   * Deletes an organization: its address stops working at once, its team can no longer sign in to it, nothing
   * is posted, and it leaves the list. Its data is kept (not erased), so a mistake can be undone from the database.
   * The caller must type the organization's web address to confirm.
   */
  app.delete("/orgs/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ confirmSlug: z.string() }), req.body ?? {});
    const org = await prismaBase.organization.findUnique({ where: { id } });
    if (!org || org.status === "archived") throw new AppError(404, "not_found", "Organization not found");
    if (org.isDefault || org.id === DEFAULT_ORG_ID) throw badRequest("The main organization cannot be deleted");
    if (b.confirmSlug.trim().toLowerCase() !== org.slug) throw badRequest(`Type ${org.slug} to confirm`);
    await prismaBase.organization.update({ where: { id }, data: { status: "archived" } });
    await prismaBase.invite.updateMany({ where: { organizationId: id, usedAt: null }, data: { expiresAt: new Date() } });
    forgetOrg(org.slug);
    await audit({ userId: req.sessionUser!.id, action: "org.deleted", entityType: "organization", entityId: id, details: { slug: org.slug, name: org.name } });
    return { ok: true };
  });

  app.post("/orgs/:id/invites", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ email: z.string().email().optional(), role: z.enum(["OWNER", "ADMIN", "EDITOR", "VIEWER", "UPLOADER"]).default("OWNER") }), req.body);
    const org = await prismaBase.organization.findUnique({ where: { id } });
    if (!org) throw new AppError(404, "not_found", "Organization not found");
    const invite = await newInvite(org.id, org.slug, req.sessionUser!.id, b.email, b.role);
    await audit({ userId: req.sessionUser!.id, action: "org.invite_created", entityType: "organization", entityId: id, details: { role: b.role, email: b.email ?? null } });
    return invite;
  });
}
