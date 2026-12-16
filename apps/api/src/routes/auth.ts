import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { AppError } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { createSession, destroySession, requireAuth } from "../auth/session.js";
import { daysLeft, expiryDate, isExpired } from "../lib/orgExpiry.js";
import { hashPassword, passwordProblems, verifyPassword } from "../auth/password.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import { parse } from "./_util.js";

const DUMMY_HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$0Jq7m8V3kV4wJm9i1Lx3Kx1wq3z9uJ8rWm1Yp5mN0s0";

export async function authRoutes(app: FastifyInstance) {
  app.post("/login", { config: { rateLimit: { max: 8, timeWindow: "5 minutes" } } }, async (req, reply) => {
    const body = parse(z.object({ email: z.string().email(), password: z.string().min(1).max(200) }), req.body);
    const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    const ok = await verifyPassword(user?.passwordHash ?? DUMMY_HASH, body.password);
    if (!user || !ok || !user.active) {
      await audit({ action: "auth.login_failed", details: { email: body.email }, ip: req.ip });
      throw new AppError(401, "invalid_credentials", "Incorrect email or password");
    }
    // The account must belong to the organization whose sign-in page this is (the super admin may enter any).
    const m = req.org ? await prisma.membership.findUnique({ where: { userId_organizationId: { userId: user.id, organizationId: req.org.id } } }) : null;
    const role = m?.active ? m.role : user.isSuperAdmin ? "OWNER" : null;
    if (!role) {
      await audit({ action: "auth.login_wrong_org", details: { email: body.email, org: req.org?.slug }, ip: req.ip });
      throw new AppError(403, "not_a_member", `This account is not part of ${req.org?.name ?? "this organization"}. Use your own organization's sign-in link.`);
    }
    const { csrfToken } = await createSession(req, reply, user);
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await audit({ userId: user.id, action: "auth.login", ip: req.ip });
    return { user: { id: user.id, email: user.email, name: user.name, role, isSuperAdmin: user.isSuperAdmin }, org: orgDto(req.org), csrfToken, permissions: ROLE_PERMISSIONS[role] };
  });

  app.post("/logout", async (req, reply) => {
    if (req.user) await audit({ userId: req.user.id, action: "auth.logout", ip: req.ip });
    await destroySession(req, reply);
    return { ok: true };
  });

  app.get("/me", async (req) => {
    if (!req.user) throw new AppError(401, "unauthenticated", "Please sign in");
    const u = req.user;
    const orgs = u.isSuperAdmin
      ? await prisma.organization.findMany({ orderBy: { createdAt: "asc" }, select: { slug: true, name: true } })
      : (await prisma.membership.findMany({ where: { userId: u.id, active: true }, include: { organization: { select: { slug: true, name: true } } } })).map((m) => m.organization);
    return { user: { id: u.id, email: u.email, name: u.name, role: u.role, isSuperAdmin: u.isSuperAdmin }, org: orgDto(req.org), orgs, csrfToken: req.csrfToken, permissions: ROLE_PERMISSIONS[u.role] };
  });

  app.post("/password", { preHandler: requireAuth(undefined, { uploader: true }) }, async (req) => {
    const body = parse(z.object({ currentPassword: z.string(), newPassword: z.string().max(200) }), req.body);
    if (!(await verifyPassword(req.user!.passwordHash, body.currentPassword))) throw new AppError(400, "invalid_password", "Current password is incorrect");
    const problem = passwordProblems(body.newPassword);
    if (problem) throw new AppError(400, "weak_password", problem);
    await prisma.user.update({ where: { id: req.user!.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
    await prisma.session.deleteMany({ where: { userId: req.user!.id, id: { not: req.sessionId } } });
    await audit({ userId: req.user!.id, action: "auth.password_changed", ip: req.ip });
    return { ok: true };
  });
}

function orgDto(o?: { id: string; slug: string; name: string; status: string; expiresAt?: Date | null } | null) {
  return o ? { id: o.id, slug: o.slug, name: o.name, status: o.status, expiresAt: expiryDate(o.expiresAt), expired: isExpired(o), daysLeft: o.expiresAt ? daysLeft(o.expiresAt) : null } : null;
}
