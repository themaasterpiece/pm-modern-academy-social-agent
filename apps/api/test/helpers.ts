import type { FastifyInstance } from "fastify";
import { prisma } from "../src/lib/db.js";
import { buildApp } from "../src/app.js";
import { bootstrap } from "../src/bootstrap.js";
import { resetSandbox } from "../src/meta/sandbox.js";
import { hashPassword } from "../src/auth/password.js";
import { updateSettings } from "../src/lib/settings.js";
import type { Role } from "../src/generated/prisma/enums.js";

let app: FastifyInstance | null = null;

/** Wipes every table (except migrations) so each test file starts clean. */
export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  // Tests run at any wall-clock time, so open the posting hours fully; the "posting hours" tests narrow them again.
  await updateSettings({ postingHours: { start: 0, end: 24 } });
}

/** Starts the real HTTP server on :3999 (the sandbox Graph server and public media must be reachable over HTTP). */
export async function startApp(): Promise<FastifyInstance> {
  if (app) return app;
  await resetDb();
  resetSandbox();
  await bootstrap();
  app = await buildApp();
  await app.listen({ port: 3999, host: "127.0.0.1" });
  return app;
}

export async function stopApp() {
  if (app) await app.close();
  app = null;
}

export interface Session { cookie: string; csrf: string; userId: string; org?: string }

export async function login(email = "owner@test.local", password = "Owner!Pass2026", org?: string): Promise<Session> {
  const res = await app!.inject({ method: "POST", url: "/api/auth/login", payload: { email, password }, headers: org ? { "x-org": org } : {} });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const body = res.json();
  return { cookie, csrf: body.csrfToken, userId: body.user.id, org };
}

const sessions = new Map<string, Session>();

/** Creates (or reuses) a user and its session. Sessions are cached so tests stay under the login rate limit. */
export async function createUser(role: Role, email = `${role.toLowerCase()}@test.local`, password = "Role!Pass2026x", orgId = "org_default", orgSlug?: string) {
  const cached = sessions.get(`${orgId}:${email}`);
  if (cached) return cached;
  const u = await prisma.user.upsert({ where: { email }, create: { email, name: role, role, passwordHash: await hashPassword(password) }, update: { role } });
  await prisma.membership.upsert({ where: { userId_organizationId: { userId: u.id, organizationId: orgId } }, create: { userId: u.id, organizationId: orgId, role }, update: { role } });
  const s = await login(email, password, orgSlug);
  sessions.set(`${orgId}:${email}`, s);
  return s;
}

export function api(s: Session) {
  const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown, opts: { csrf?: boolean } = {}) =>
    app!.inject({ method, url, payload: payload as object | undefined, headers: { cookie: s.cookie, ...(s.org ? { "x-org": s.org } : {}), ...(opts.csrf === false ? {} : { "x-csrf-token": s.csrf }) } });
  return {
    get: (url: string) => call("GET", url),
    post: (url: string, body: unknown = {}, opts?: { csrf?: boolean }) => call("POST", url, body, opts),
    put: (url: string, body: unknown = {}) => call("PUT", url, body),
    patch: (url: string, body: unknown = {}) => call("PATCH", url, body),
    del: (url: string, body?: unknown) => call("DELETE", url, body),
  };
}

/** Runs the sandbox OAuth flow, connecting the fake Page + Instagram account. */
export async function connectSandbox(s: Session) {
  const start = await api(s).get("/api/meta/oauth/start");
  const url = new URL(start.json().url);
  const cb = new URL(url.searchParams.get("redirect_uri")!);
  const res = await app!.inject({ method: "GET", url: `${cb.pathname}?code=sandbox-code-test&state=${url.searchParams.get("state")}` });
  if (res.statusCode !== 302) throw new Error(`oauth callback failed ${res.statusCode} ${res.body}`);
  return prisma.socialAccount.findMany();
}
