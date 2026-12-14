import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { canAssignRole } from "../auth/permissions.js";
import { hashPassword, passwordProblems } from "../auth/password.js";
import { idParam, parse } from "./_util.js";

const role = z.enum(["OWNER", "ADMIN", "EDITOR", "VIEWER", "UPLOADER"]);
const pub = { id: true, email: true, name: true, role: true, active: true, lastLoginAt: true, createdAt: true } as const;

export async function userRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth("users:manage"));

  app.get("/", async () => prisma.user.findMany({ select: pub, orderBy: { createdAt: "asc" } }));

  app.post("/", async (req) => {
    const b = parse(z.object({ email: z.string().email(), name: z.string().min(1).max(100), role, password: z.string().max(200) }), req.body);
    if (!canAssignRole(req.user!.role, b.role)) throw forbidden("You cannot assign this role");
    const problem = passwordProblems(b.password);
    if (problem) throw badRequest(problem);
    const user = await prisma.user.create({ data: { email: b.email.toLowerCase(), name: b.name, role: b.role, passwordHash: await hashPassword(b.password) }, select: pub });
    await audit({ userId: req.user!.id, action: "user.created", entityType: "user", entityId: user.id, details: { email: user.email, role: user.role } });
    return user;
  });

  app.patch("/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().min(1).max(100).optional(), role: role.optional(), active: z.boolean().optional(), password: z.string().max(200).optional() }), req.body);
    const target = await prisma.user.findUniqueOrThrow({ where: { id } });
    if (!canAssignRole(req.user!.role, target.role) || (b.role && !canAssignRole(req.user!.role, b.role))) throw forbidden("You cannot modify this user");
    if (id === req.user!.id && (b.active === false || (b.role && b.role !== target.role))) throw badRequest("You cannot deactivate or change the role of your own account");
    if (target.role === "OWNER" && (b.active === false || (b.role && b.role !== "OWNER"))) {
      const owners = await prisma.user.count({ where: { role: "OWNER", active: true } });
      if (owners <= 1) throw badRequest("At least one active owner is required");
    }
    if (b.password) {
      const problem = passwordProblems(b.password);
      if (problem) throw badRequest(problem);
    }
    const user = await prisma.user.update({ where: { id }, data: { name: b.name, role: b.role, active: b.active, ...(b.password ? { passwordHash: await hashPassword(b.password) } : {}) }, select: pub });
    if (b.active === false || b.password) await prisma.session.deleteMany({ where: { userId: id } });
    await audit({ userId: req.user!.id, action: "user.updated", entityType: "user", entityId: id, details: { ...b, password: b.password ? "[changed]" : undefined } });
    return user;
  });
}
