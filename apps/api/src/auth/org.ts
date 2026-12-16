import type { FastifyReply, FastifyRequest, HookHandlerDoneFunction } from "fastify";
import { prismaBase } from "../lib/db.js";
import { AppError } from "../lib/errors.js";
import { DEFAULT_ORG_ID, withOrg } from "../lib/tenant.js";
import type { Organization, Role } from "../generated/prisma/client.js";
import { isExpired } from "../lib/orgExpiry.js";

declare module "fastify" {
  interface FastifyRequest {
    org?: Organization;
  }
}

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

/** Path segments that are app pages, never organization names. */
export const RESERVED_SLUGS = new Set([
  "admin", "api", "media", "login", "invite", "welcome", "privacy", "data-deletion", "terms", "m", "upload", "assets", "static", "__sandbox", "l", "r", "health", "healthz",
  // Old organization-less dashboard pages (they redirect to the default organization).
  "approvals", "calendar", "studio", "competitors", "brand", "media-library", "integrations", "analytics", "admissions", "automation", "notifications", "publishing", "settings", "users",
]);

const cache = new Map<string, { org: Organization | null; at: number }>();
export function forgetOrg(slug?: string) {
  if (slug) cache.delete(slug);
  else cache.clear();
}

async function bySlug(slug: string): Promise<Organization | null> {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < 30_000) return hit.org;
  const org = await prismaBase.organization.findUnique({ where: { slug } });
  cache.set(slug, { org, at: Date.now() });
  return org;
}

/**
 * onRequest hook (after loadSession): which organization this request is for.
 * The dashboard sends `x-org: <slug>`; links opened directly may carry `?org=<slug>`. Without either, the
 * default organization (PM Modern Academy) is used, so old links and clients keep working.
 * The signed-in user's role becomes their role in THAT organization; a user who is not a member is treated
 * as signed out there (super admins act as owners everywhere).
 */
export async function resolveOrg(req: FastifyRequest) {
  const header = req.headers["x-org"];
  const fromQuery = (req.query as Record<string, unknown> | undefined)?.org;
  const slug = (typeof header === "string" && header) || (typeof fromQuery === "string" && fromQuery) || "";
  let org: Organization | null;
  if (slug) {
    org = await bySlug(slug.toLowerCase());
    if (!org) throw new AppError(404, "org_not_found", "This organization does not exist");
  } else {
    org = await prismaBase.organization.findUnique({ where: { id: DEFAULT_ORG_ID } });
  }
  if (!org) return; // fresh database before bootstrap
  req.org = org;
  if (req.user) {
    const m = await prismaBase.membership.findUnique({ where: { userId_organizationId: { userId: req.user.id, organizationId: org.id } } });
    if (m?.active) req.user = { ...req.user, role: m.role };
    else if (req.user.isSuperAdmin) req.user = { ...req.user, role: "OWNER" as Role };
    else req.user = undefined;
  }
  const isSuper = !!req.user?.isSuperAdmin || !!req.sessionUser?.isSuperAdmin;
  if (org.status === "archived" && !isSuper) throw new AppError(404, "org_not_found", "This organization does not exist");
  if (org.status !== "active" && !isSuper && req.url.startsWith("/api/") && !req.url.startsWith("/api/org/")) {
    throw new AppError(403, "org_suspended", "This organization's account is paused. Please contact the platform administrator.");
  }
  // After its paid period an organization is read-only: it can sign in and look, but not change anything.
  if (isExpired(org) && !isSuper && WRITE_METHODS.has(req.method) && req.url.startsWith("/api/") && !READ_ONLY_EXEMPT.some((p) => req.url.startsWith(p))) {
    throw new AppError(403, "org_expired", "This account has expired, so it is read-only. Please contact the platform administrator to renew it.");
  }
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Still allowed when expired: signing in and out, changing one's own password, and the public organization pages. */
const READ_ONLY_EXEMPT = ["/api/auth/", "/api/org/", "/api/admin/"];

/** preValidation hook (callback style, so the context covers the handler): run the rest of the request as the organization. */
export function runInOrg(req: FastifyRequest, _reply: FastifyReply, done: HookHandlerDoneFunction) {
  withOrg(req.org?.id ?? DEFAULT_ORG_ID, done);
}

export function requireSuperAdmin() {
  return async (req: FastifyRequest) => {
    if (!req.user && !req.sessionUser) throw new AppError(401, "unauthenticated", "Please sign in");
    if (!req.sessionUser?.isSuperAdmin) throw new AppError(403, "forbidden", "Only the platform administrator can do this");
  };
}
