import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { prisma, prismaBase } from "../lib/db.js";
import { DEFAULT_ORG_ID, withOrg } from "../lib/tenant.js";
import { audit } from "../lib/audit.js";
import { logger } from "../lib/logger.js";
import { requireAuth } from "../auth/session.js";
import { checkTokenHealth, completeOAuth, disconnect, metaConfigured, REQUIRED_SCOPES, redirectUri, setActiveAccount, startOAuth } from "../meta/oauth.js";
import { igQuota } from "../meta/publish.js";
import { pageToken } from "../meta/oauth.js";
import { idParam, parse } from "./_util.js";

export async function metaRoutes(app: FastifyInstance) {
  app.get("/status", { preHandler: requireAuth() }, async () => {
    const accounts = await prisma.socialAccount.findMany({ orderBy: [{ platform: "asc" }, { createdAt: "asc" }], include: { tokens: { select: { kind: true, expiresAt: true, dataAccessExpiresAt: true, scopes: true, updatedAt: true } } } });
    const userToken = await prisma.oAuthToken.findFirst({ where: { kind: "user_long_lived" }, orderBy: { createdAt: "desc" }, select: { expiresAt: true, scopes: true, createdAt: true } });
    let quota: { used: number; total: number } | null = null;
    const ig = accounts.find((a) => a.platform === "INSTAGRAM" && a.active);
    if (ig && ig.status !== "NOT_CONNECTED") quota = await igQuota(ig.externalId, await pageToken(ig.id)).catch(() => null);
    return {
      mode: env.META_MODE, configured: metaConfigured(), graphVersion: env.META_GRAPH_VERSION, redirectUri: redirectUri(), requiredScopes: REQUIRED_SCOPES,
      publicBaseUrl: env.PUBLIC_BASE_URL, publicUrlIsHttps: env.PUBLIC_BASE_URL.startsWith("https://"),
      accounts, userToken, instagramQuota: quota,
    };
  });

  app.get("/oauth/start", { preHandler: requireAuth("integrations:manage") }, async (req) => ({ url: await startOAuth(req.user!.id) }));

  /** Facebook redirects here. No session needed: the state parameter binds the flow to the admin who started it. */
  app.get("/oauth/callback", async (req, reply) => {
    const q = parse(z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional(), error_description: z.string().optional() }), req.query);
    // The callback carries no org header: the stored state says which organisation started the flow.
    const st = q.state ? await prismaBase.oAuthState.findUnique({ where: { state: q.state }, select: { organizationId: true } }) : null;
    const orgId = st?.organizationId ?? DEFAULT_ORG_ID;
    const org = await prismaBase.organization.findUnique({ where: { id: orgId }, select: { slug: true } });
    const back = `${env.APP_BASE_URL.replace(/\/$/, "")}/${org?.slug ?? "pm-modern-academy"}/integrations/facebook`;
    if (q.error || !q.code || !q.state) return reply.redirect(`${back}?error=${encodeURIComponent(q.error_description ?? q.error ?? "Authorisation was cancelled")}`);
    try {
      const { userId, accounts } = await withOrg(orgId, () => completeOAuth(q.code!, q.state!));
      await withOrg(orgId, () => audit({ userId, action: "meta.oauth_completed", details: { accounts: accounts.map((a) => `${a.platform}:${a.name}`) } }));
      return reply.redirect(`${back}?connected=${accounts.length}`);
    } catch (err) {
      logger.error({ err }, "OAuth callback failed");
      return reply.redirect(`${back}?error=${encodeURIComponent((err as Error).message)}`);
    }
  });

  app.post("/check", { preHandler: requireAuth("integrations:manage") }, async () => ({ results: await checkTokenHealth() }));

  app.post("/accounts/:id/activate", { preHandler: requireAuth("integrations:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await setActiveAccount(id);
    await audit({ userId: req.user!.id, action: "meta.account_activated", entityType: "social_account", entityId: id });
    return { ok: true };
  });

  app.post("/disconnect", { preHandler: requireAuth("integrations:manage") }, async (req) => {
    const b = parse(z.object({ platform: z.enum(["FACEBOOK", "INSTAGRAM"]).optional() }), req.body);
    await disconnect(b.platform);
    await audit({ userId: req.user!.id, action: "meta.disconnected", details: b });
    return { ok: true };
  });
}
