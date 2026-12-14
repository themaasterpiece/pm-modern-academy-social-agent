import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { audit } from "../lib/audit.js";
import { requireAuth } from "../auth/session.js";
import { encrypt, decrypt, mask } from "../lib/crypto.js";
import { blockReason, testProvider, usageFor } from "../ai/router.js";
import { PROVIDER_CATALOG, BUILTIN_PROVIDERS } from "../ai/catalog.js";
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
});

/** Never returns the key itself: only a masked hint. */
async function dto(c: AiProviderConfig) {
  let keyHint: string | null = null;
  if (c.encryptedApiKey) {
    try { keyHint = mask(decrypt(c.encryptedApiKey)); } catch { keyHint = "(cannot decrypt: ENCRYPTION_KEY changed?)"; }
  }
  const { encryptedApiKey: _omit, ...rest } = c;
  return { ...rest, hasKey: !!c.encryptedApiKey, keyHint, builtin: BUILTIN_PROVIDERS.has(c.provider), usage: await usageFor(c.id), blockedReason: c.enabled ? await blockReason(c) : "disabled" };
}

export async function providerRoutes(app: FastifyInstance) {
  app.get("/catalog", { preHandler: requireAuth() }, async () => PROVIDER_CATALOG);

  app.get("/", { preHandler: requireAuth() }, async () => {
    const rows = await prisma.aiProviderConfig.findMany({ orderBy: [{ capability: "asc" }, { priority: "asc" }] });
    return Promise.all(rows.map(dto));
  });

  app.post("/", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const b = parse(createBody, req.body);
    const cat = PROVIDER_CATALOG.find((p) => p.provider === b.provider);
    if (!cat) throw badRequest(`Unknown provider ${b.provider}`);
    if (!cat.capabilities.includes(b.capability)) throw badRequest(`${cat.name} does not support ${b.capability}`);
    if (cat.needsKey && !b.apiKey) throw badRequest(`${cat.name} needs an API key`);
    for (const f of cat.extraFields ?? []) if (f.required && !b.extra?.[f.key]) throw badRequest(`${f.label} is required`);
    const isFree = b.isFree ?? cat.isFreeDefault;
    const row = await prisma.aiProviderConfig.create({
      data: {
        capability: b.capability, provider: b.provider, label: b.label, encryptedApiKey: b.apiKey ? encrypt(b.apiKey) : null, extra: b.extra, model: b.model || cat.defaultModel?.[b.capability] || null,
        priority: b.priority, enabled: b.enabled, isFree, allowPaid: b.allowPaid, costPerUnitUsd: b.costPerUnitUsd, dailyLimit: b.dailyLimit ?? null, monthlyLimit: b.monthlyLimit ?? null,
        // Paid providers always get a cost ceiling so usage can never be unbounded by accident.
        monthlyCostLimitUsd: b.monthlyCostLimitUsd ?? (isFree ? null : 10),
      },
    });
    await audit({ userId: req.user!.id, action: "provider.created", entityType: "ai_provider", entityId: row.id, details: { provider: b.provider, capability: b.capability, allowPaid: b.allowPaid, isFree } });
    return dto(row);
  });

  app.patch("/:id", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(createBody.omit({ capability: true, provider: true }).partial().extend({ apiKey: z.string().trim().min(8).max(500).nullable().optional() }), req.body);
    const existing = await prisma.aiProviderConfig.findUniqueOrThrow({ where: { id } });
    const { apiKey, ...rest } = b;
    const row = await prisma.aiProviderConfig.update({
      where: { id },
      data: { ...rest, ...(apiKey !== undefined ? { encryptedApiKey: apiKey ? encrypt(apiKey) : null } : {}) },
    });
    const details: Record<string, unknown> = { ...rest };
    if (apiKey !== undefined) details.apiKey = apiKey ? "replaced" : "removed";
    if (rest.allowPaid !== undefined && rest.allowPaid !== existing.allowPaid) details.paidAuthorisationChanged = rest.allowPaid;
    await audit({ userId: req.user!.id, action: "provider.updated", entityType: "ai_provider", entityId: id, details });
    return dto(row);
  });

  app.delete("/:id", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const c = await prisma.aiProviderConfig.findUniqueOrThrow({ where: { id } });
    if (BUILTIN_PROVIDERS.has(c.provider)) throw badRequest("Built-in providers cannot be deleted (disable them instead)");
    await prisma.aiProviderConfig.delete({ where: { id } });
    await audit({ userId: req.user!.id, action: "provider.deleted", entityType: "ai_provider", entityId: id, details: { provider: c.provider } });
    return { ok: true };
  });

  /** Test makes one small real call (text: ~20 tokens; image: one 512px image). Paid providers need allowPaid. */
  app.post("/:id/test", { preHandler: requireAuth("providers:manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const c = await prisma.aiProviderConfig.findUniqueOrThrow({ where: { id } });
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
      FROM "AiUsage" WHERE "createdAt" >= ${since} GROUP BY 1 ORDER BY 1`;
    return {
      days: q.days,
      monthCostUsd: monthTotal._sum.costUsd ?? 0,
      byProvider: byProvider.map((r) => ({ provider: r.providerName, capability: r.capability, calls: r._count._all, units: r._sum.units ?? 0, costUsd: r._sum.costUsd ?? 0, inputTokens: r._sum.inputTokens ?? 0, outputTokens: r._sum.outputTokens ?? 0 })),
      daily,
      recentFailures,
    };
  });
}
