import "@fastify/cookie";
import type { FastifyReply, FastifyRequest } from "fastify";
import { env, isProd } from "../config/env.js";
import { prisma } from "../lib/db.js";
import { randomToken, safeEqual, sha256 } from "../lib/crypto.js";
import { AppError, forbidden } from "../lib/errors.js";
import type { User } from "../generated/prisma/client.js";
import { can, type Permission } from "./permissions.js";

export const SESSION_COOKIE = "pmma_sid";

declare module "fastify" {
  interface FastifyRequest {
    user?: User;
    /** The signed-in account before organization membership is applied (super admin routes use this). */
    sessionUser?: User;
    sessionId?: string;
    csrfToken?: string;
  }
}

export async function createSession(req: FastifyRequest, reply: FastifyReply, user: User) {
  const raw = randomToken(32);
  const csrf = randomToken(24);
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600_000);
  await prisma.session.create({
    data: {
      id: sha256(raw),
      userId: user.id,
      csrfToken: csrf,
      ip: req.ip,
      userAgent: req.headers["user-agent"]?.slice(0, 300),
      expiresAt,
    },
  });
  reply.setCookie(SESSION_COOKIE, raw, {
    httpOnly: true,
    secure: env.COOKIE_SECURE || isProd,
    sameSite: "strict",
    path: "/",
    expires: expiresAt,
    signed: true,
  });
  return { csrfToken: csrf, expiresAt };
}

/** Keeps the current session (e.g. on a trusted phone) signed in for `days` days. */
export async function extendSession(req: FastifyRequest, reply: FastifyReply, days: number) {
  const cookie = req.cookies[SESSION_COOKIE];
  if (!req.sessionId || !cookie) return;
  const unsigned = req.unsignCookie(cookie);
  if (!unsigned.valid || !unsigned.value) return;
  const expiresAt = new Date(Date.now() + days * 86400_000);
  await prisma.session.update({ where: { id: req.sessionId }, data: { expiresAt } });
  reply.setCookie(SESSION_COOKIE, unsigned.value, { httpOnly: true, secure: env.COOKIE_SECURE || isProd, sameSite: "lax", path: "/", expires: expiresAt, signed: true });
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply) {
  if (req.sessionId) await prisma.session.deleteMany({ where: { id: req.sessionId } });
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** onRequest hook: resolves the user from the signed session cookie. */
export async function loadSession(req: FastifyRequest) {
  const cookie = req.cookies[SESSION_COOKIE];
  if (!cookie) return;
  const unsigned = req.unsignCookie(cookie);
  if (!unsigned.valid || !unsigned.value) return;
  const id = sha256(unsigned.value);
  const session = await prisma.session.findUnique({ where: { id }, include: { user: true } });
  if (!session || session.expiresAt < new Date() || !session.user.active) return;
  req.user = session.user;
  req.sessionUser = session.user;
  req.sessionId = id;
  req.csrfToken = session.csrfToken;
  // Touch at most once every 5 minutes
  if (Date.now() - session.lastSeenAt.getTime() > 300_000) {
    await prisma.session.update({ where: { id }, data: { lastSeenAt: new Date() } });
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Require an authenticated user (and a valid CSRF header for mutating requests). */
/**
 * Route guard. Staff uploaders (role UPLOADER) may only use routes that need "media:upload" or that opt in
 * with { uploader: true }; everything else in the dashboard API is closed to them.
 */
export function requireAuth(perm?: Permission, opts: { uploader?: boolean } = {}) {
  return async (req: FastifyRequest) => {
    if (!req.user) throw new AppError(401, "unauthenticated", "Please sign in");
    if (req.user.role === "UPLOADER" && perm !== "media:upload" && !opts.uploader) throw forbidden();
    if (!SAFE_METHODS.has(req.method)) {
      const header = req.headers["x-csrf-token"];
      if (typeof header !== "string" || !req.csrfToken || !safeEqual(header, req.csrfToken)) {
        throw new AppError(403, "csrf", "Invalid or missing CSRF token");
      }
    }
    if (perm && !can(req.user.role, perm)) throw forbidden();
  };
}
