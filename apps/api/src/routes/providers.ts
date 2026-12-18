import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { FastifyRequest } from "fastify";
import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId } from "../lib/tenant.js";
import { AppError } from "../lib/errors.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { encrypt, decrypt, mask } from "../lib/crypto.js";
import { blockReason, platformAllowance, testProvider, usageFor } from "../ai/router.js";
import { PROVIDER_CATALOG, BUILTIN_PROVIDERS } from "../ai/catalog.js";
import { listModels } from "../ai/providers/more.js";
import { badRequest } from "../lib/errors.js";
import { istNow } from "../lib/time.js";
import { idParam, parse } from "./_util.js";
import type { AiProviderConfig } from "../generated/prisma/client.js";

const CAPS = ["text", "image", "video", "voice", "stock"] as const;

const createBody = z.object({
  capability: z.enum(CAPS),
  provider: z.string().min(2).max(40),
  label: z.string().trim().min(2).max(120),
  apiKey: z.string().trim().min(8).max(500).optional(),
  extra: z.record(z.string(), z.string().max(500)).optional(),
  model: z.string().trim().max(200).optional(),
  priority: z.number().int().min(0).max(99).default(10),
  enabled: z.boolean().default(true),
  isFree: z.boolean().optional(),
  allowPaid: z.boolean().default(false),
  costPerUnitUsd: z.number().min(0).max(1000).default(0),
  dailyLimit: z.number().int().min(0).nullable().optional(),
  monthlyLimit: z.number().int().min(0).nullable().optional(),
  monthlyCostLimitUsd: z.number().min(0).max(10000).nullable().optional(),
  /** Super admin only: a shared platform key every organisation can use (within its daily allowance). */
  platform: z.boolean().optional(),
});

const isSuper = (req: FastifyRequest) => !!req.sessionUser?.isSuperAdmin;

/** Loads a config this organisation may see. Platform keys are visible to all but changed only by the super admin. */
async function loadConfig(req: FastifyRequest, id: string, forWrite: boolean) {
  const c = await prismaBase.aiProviderConfig.findUnique({ where: { id } });
  if (!c || (c.organizationId !== null && c.organizationId !== currentOrgId())) throw new AppError(404, "not_found", "Provider not found");
  if (forWrite && c.organizationId === null && !isSuper(req)) throw new AppError(403, "forbidden", "This is a shared platform key. Add your own key instead, or ask the platform administrator.");
  return c;
}

/** Never returns the key itself: only a masked hint. */
async function dto(c: AiProviderConfig, superAdmin = false) {
  const platform = c.organizationId === null;
  let keyHint: string | null = null;
  if (c.encryptedApiKey && platform && !superAdmin) keyHint = "(shared platform key)";
  else if (c.encryptedApiKey) {
    try { keyHint = mask(decrypt(c.encryptedApiKey)); } catch { keyHint = "(cannot decrypt: ENCRYPTION_KEY changed?)"; }
  }
  const { encryptedApiKey: _omit, ...rest } = c;
  return {
    ...rest, platform, editable: !platform || superAdmin, hasKey: !!c.encryptedApiKey, keyHint, builtin: BUILTIN_PROVIDERS.has(c.provider),
    usage: await usageFor(c.id, platform && !superAdmin ? "org" : "all"), blockedReason: c.enabled ? await blockReason(c) : "disabled",
  };
}

export async function providerRoutes(app: FastifyInstance) {
  app.get("/catalog", { preHandler: requireAuth() }, async () => PROVIDER_CATALOG);

  app.get("/", { preHandler: requireAuth() }, async (req) => {
    const rows = await prismaBase.aiProviderConfig.findMany({
      where: { OR: [{ organizationId: currentOrgId() }, { organizationId: null }] },
      orderBy: [{ capability: "asc" }, { priority: "asc" }],
    });
    rows.sort((a, b) => a.capability.localeCompare(b.capability) || Number(a.organizationId === null) - Number(b.organizationId === null) || a.priority - b.priority);
    return Promise.all(rows.map((r) => dto(r, isSuper(req))));
  });

  /** Lists the models an OpenAI-compatible provider offers, using the typed key or a saved provider's key. */
  app.post("/models", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const b = parse(z.object({ provider: z.string().min(2).max(40), apiKey: z.string().trim().max(500).optional(), baseUrl: z.string().trim().max(500).optional(), id: z.string().optional() }), req.body);
    const cat = PROVIDER_CATALOG.find((p) => p.provider === b.provider);
    if (!cat) throw badRequest(`Unknown provider ${b.provider}`);
    if (!cat.listsModels) return { models: cat.models ? Object.values(cat.models).flat() : [], listed: false };
    let apiKey = b.apiKey;
    let baseUrl = b.baseUrl || undefined;
    if (!apiKey && b.id) {
      const c = await loadConfig(req, b.id, true);
      if (c.encryptedApiKey) apiKey = decrypt(c.encryptedApiKey);
      baseUrl ??= ((c.extra as Record<string, string> | null)?.baseUrl) || undefined;
    }
    if (!apiKey) throw badRequest("Enter the API key first");
    if (baseUrl && !/^https:\/\//i.test(baseUrl)) throw badRequest("API address must start with https://");
    try {
      const models = await listModels({ apiKey, extra: baseUrl ? { baseUrl } : {} }, cat.baseUrl);
      return { models: models.slice(0, 500), listed: true };
    } catch (e) {
      return { models: cat.models ? Object.values(cat.models).flat() : [], listed: false, error: (e as Error).message.slice(0, 300) };
    }
  });

  app.get("/allowance", { preHandler: requireAuth() }, async () => platformAllowance());

  app.post("/", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const b = parse(createBody, req.body);
    const cat = PROVIDER_CATALOG.find((p) => p.provider === b.provider);
    if (!cat) throw badRequest(`Unknown provider ${b.provider}`);
    if (!cat.capabilities.includes(b.capability)) throw badRequest(`${cat.name} does not support ${b.capability}`);
    if (cat.needsKey && !b.apiKey) throw badRequest(`${cat.name} needs an API key`);
    for (const f of cat.extraFields ?? []) if (f.required && !b.extra?.[f.key]) throw badRequest(`${f.label} is required`);
    if (!b.model && !cat.defaultModel?.[b.capability] && (cat.custom || cat.listsModels)) throw badRequest(`Enter the model name for ${cat.custom ? b.label : cat.name}`);
    if (b.extra?.baseUrl && !/^https:\/\/[^\s]+$/i.test(b.extra.baseUrl)) throw badRequest("API address must start with https://");
    const isFree = b.isFree ?? cat.isFreeDefault;
    if (b.platform && !isSuper(req)) throw new AppError(403, "forbidden", "Only the platform administrator can add shared keys");
    const row = await prismaBase.aiProviderConfig.create({
      data: {
        organizationId: b.platform ? null : currentOrgId(),
        capability: b.capability, provider: b.provider, label: b.label, encryptedApiKey: b.apiKey ? encrypt(b.apiKey) : null, extra: b.extra, model: b.model || cat.defaultModel?.[b.capability] || null,
        priority: b.priority, enabled: b.enabled, isFree, allowPaid: b.allowPaid, costPerUnitUsd: b.costPerUnitUsd, dailyLimit: b.dailyLimit ?? null, monthlyLimit: b.monthlyLimit ?? null,
        // Paid providers always get a cost ceiling so usage can never be unbounded by accident.
        monthlyCostLimitUsd: b.monthlyCostLimitUsd ?? (isFree ? null : 10),
      },
    });
    await audit({ userId: req.user!.id, action: "provider.created", entityType: "ai_provider", entityId: row.id, details: { provider: b.provider, capability: b.capability, allowPaid: b.allowPaid, isFree } });
    return dto(row, isSuper(req));
  });

  app.patch("/:id", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(createBody.omit({ capability: true, provider: true }).partial().extend({ apiKey: z.string().trim().min(8).max(500).nullable().optional() }), req.body);
    const existing = await loadConfig(req, id, true);
    const { apiKey, platform: _p, ...rest } = b;
    const row = await prismaBase.aiProviderConfig.update({
      where: { id },
      data: { ...rest, ...(apiKey !== undefined ? { encryptedApiKey: apiKey ? encrypt(apiKey) : null } : {}) },
    });
    const details: Record<string, unknown> = { ...rest };
    if (apiKey !== undefined) details.apiKey = apiKey ? "replaced" : "removed";
    if (rest.allowPaid !== undefined && rest.allowPaid !== existing.allowPaid) details.paidAuthorisationChanged = rest.allowPaid;
    await audit({ userId: req.user!.id, action: "provider.updated", entityType: "ai_provider", entityId: id, details });
    return dto(row, isSuper(req));
  });

  app.delete("/:id", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const c = await loadConfig(req, id, true);
    if (BUILTIN_PROVIDERS.has(c.provider)) throw badRequest("Built-in providers cannot be deleted (disable them instead)");
    await prismaBase.aiProviderConfig.delete({ where: { id } });
    await audit({ userId: req.user!.id, action: "provider.deleted", entityType: "ai_provider", entityId: id, details: { provider: c.provider } });
    return { ok: true };
  });

  /** Test makes one small real call (text: ~20 tokens; image: one 512px image). Paid providers need allowPaid. */
  app.post("/:id/test", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const c = await loadConfig(req, id, false);
    if (!c.isFree && !c.allowPaid) return { ok: false, message: "This is a paid provider. Tick 'Allow paid usage' first; the test makes one very small paid call." };
    const r = await testProvider(id);
    await audit({ userId: req.user!.id, action: "provider.tested", entityType: "ai_provider", entityId: id, details: { ok: r.ok } });
    return r;
  });

  app.get("/usage", { preHandler: requireAuth() }, async (req) => {
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }), req.query);
    const since = istNow().minus({ days: q.days }).startOf("day").toJSDate();
    const monthStart = istNow().startOf("month").toJSDate();
    const [byProvider, monthTotal, recentFailures] = await Promise.all([
      prisma.aiUsage.groupBy({ by: ["providerName", "capability"], where: { createdAt: { gte: since } }, _sum: { units: true, costUsd: true, inputTokens: true, outputTokens: true }, _count: { _all: true } }),
      prisma.aiUsage.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { costUsd: true } }),
      prisma.aiUsage.findMany({ where: { success: false, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 20, select: { createdAt: true, providerName: true, capability: true, purpose: true, error: true } }),
    ]);
    const daily = await prisma.$queryRaw<{ day: string; cost: number; calls: number }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day, COALESCE(SUM("costUsd"),0)::float AS cost, COUNT(*)::int AS calls
      FROM "AiUsage" WHERE "createdAt" >= ${since} AND "organizationId" = ${currentOrgId()} GROUP BY 1 ORDER BY 1`;
    return {
      days: q.days,
      monthCostUsd: monthTotal._sum.costUsd ?? 0,
      byProvider: byProvider.map((r) => ({ provider: r.providerName, capability: r.capability, calls: r._count._all, units: r._sum.units ?? 0, costUsd: r._sum.costUsd ?? 0, inputTokens: r._sum.inputTokens ?? 0, outputTokens: r._sum.outputTokens ?? 0 })),
      daily,
      recentFailures,
    };
  });
}
