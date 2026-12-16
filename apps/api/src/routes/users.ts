import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { canAssignRole } from "../auth/permissions.js";
import { hashPassword, passwordProblems } from "../auth/password.js";
import { currentOrgId } from "../lib/tenant.js";
import { idParam, parse } from "./_util.js";

const role = z.enum(["OWNER", "ADMIN", "EDITOR", "VIEWER", "UPLOADER"]);

/** Users are accounts; what they may do in an organization comes from their membership there. */
async function members() {
  const ms = await prisma.membership.findMany({ where: { organizationId: currentOrgId() }, include: { user: true }, orderBy: { createdAt: "asc" } });
  return ms.map((m) => ({ id: m.user.id, email: m.user.email, name: m.user.name, role: m.role, active: m.active && m.user.active, lastLoginAt: m.user.lastLoginAt, createdAt: m.createdAt }));
}

async function member(userId: string) {
  return (await members()).find((u) => u.id === userId);
}

export async function userRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth("users:manage"));

  app.get("/", async () => members());

  app.post("/", async (req) => {
    const b = parse(z.object({ email: z.string().email(), name: z.string().min(1).max(100), role, password: z.string().max(200) }), req.body);
    if (!canAssignRole(req.user!.role, b.role)) throw forbidden("You cannot assign this role");
    const email = b.email.toLowerCase();
    const orgId = currentOrgId();
    let user = await prisma.user.findUnique({ where: { email } });
    if (user && (await prisma.membership.findUnique({ where: { userId_organizationId: { userId: user.id, organizationId: orgId } } }))) throw badRequest("This person is already a user here");
    if (!user) {
      const problem = passwordProblems(b.password);
      if (problem) throw badRequest(problem);
      user = await prisma.user.create({ data: { email, name: b.name, role: b.role, passwordHash: await hashPassword(b.password) } });
    }
    // An existing account (e.g. someone who also works at another organization) keeps its own password.
    await prisma.membership.create({ data: { userId: user.id, organizationId: orgId, role: b.role } });
    await audit({ userId: req.user!.id, action: "user.created", entityType: "user", entityId: user.id, details: { email, role: b.role } });
    return member(user.id);
  });

  app.patch("/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().min(1).max(100).optional(), role: role.optional(), active: z.boolean().optional(), password: z.string().max(200).optional() }), req.body);
    const orgId = currentOrgId();
    const m = await prisma.membership.findUnique({ where: { userId_organizationId: { userId: id, organizationId: orgId } } });
    if (!m) throw forbidden("This person is not a user of this organization");
    if (!canAssignRole(req.user!.role, m.role) || (b.role && !canAssignRole(req.user!.role, b.role))) throw forbidden("You cannot modify this user");
    if (id === req.user!.id && (b.active === false || (b.role && b.role !== m.role))) throw badRequest("You cannot deactivate or change the role of your own account");
    if (m.role === "OWNER" && (b.active === false || (b.role && b.role !== "OWNER"))) {
      const owners = await prisma.membership.count({ where: { organizationId: orgId, role: "OWNER", active: true } });
      if (owners <= 1) throw badRequest("At least one active owner is required");
    }
    const elsewhere = await prisma.membership.count({ where: { userId: id, organizationId: { not: orgId } } });
    if ((b.password || b.name) && elsewhere) throw badRequest("This person also uses another organization, so only they can change their name or password");
    if (b.password) {
      const problem = passwordProblems(b.password);
      if (problem) throw badRequest(problem);
    }
    await prisma.membership.update({ where: { id: m.id }, data: { role: b.role, active: b.active } });
    if (b.name || b.password) await prisma.user.update({ where: { id }, data: { name: b.name, ...(b.password ? { passwordHash: await hashPassword(b.password) } : {}) } });
    if (b.password || (b.active === false && !elsewhere)) await prisma.session.deleteMany({ where: { userId: id } });
    await audit({ userId: req.user!.id, action: "user.updated", entityType: "user", entityId: id, details: { ...b, password: b.password ? "[changed]" : undefined } });
    return member(id);
  });
}
