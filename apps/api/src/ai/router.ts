import { prisma, prismaBase } from "../lib/db.js";
import { currentOrgId, DEFAULT_ORG_ID } from "../lib/tenant.js";
import { currentPlace, localize, localizeDeep } from "../lib/place.js";
import { decrypt, sha256 } from "../lib/crypto.js";
import { logger } from "../lib/logger.js";
import { istNow } from "../lib/time.js";
import { notify } from "../notify/index.js";
import type { AiProviderConfig } from "../generated/prisma/client.js";
import { anthropicProvider } from "./providers/anthropic.js";
import { cloudflareImageProvider } from "./providers/cloudflare.js";
import { geminiImageProvider, geminiTextProvider } from "./providers/gemini.js";
import { openaiCompatImageProvider, pollinationsImageProvider } from "./providers/openaiCompat.js";
import { replicateVideoProvider } from "./providers/replicate.js";
import { templateTextProvider } from "./providers/template.js";
import { azureTtsProvider, elevenLabsProvider, googleTtsProvider, silentVoiceProvider } from "./providers/voice.js";
import { pexelsProvider, pixabayProvider } from "./providers/stock.js";
import { falImageProvider, falVideoProvider, openaiCompatSpeech, openaiCompatText, replicateImageProvider, sarvamVoiceProvider, stabilityImageProvider } from "./providers/more.js";
import { PROVIDER_CATALOG } from "./catalog.js";
import { localRenderImageProvider } from "../creative/illustration.js";
import { localFfmpegVideoProvider } from "../creative/reel.js";
import {
  AiUnavailableError, ProviderError,
  type BinaryResult, type Capability, type ImageProvider, type ImageRequest, type ProviderContext, type StockProvider, type StockRequest, type StockResult,
  type TextProvider, type TextRequest, type TextResult, type VideoProvider, type VideoRequest, type VoiceProvider, type VoiceRequest,
} from "./types.js";

export const TEXT_PROVIDERS: Record<string, TextProvider> = {
  anthropic: anthropicProvider,
  gemini: geminiTextProvider,
  template: templateTextProvider,
  custom_text: openaiCompatText("custom_text"),
  // OpenAI-compatible services from the catalog (same adapter, their own address).
  ...Object.fromEntries(PROVIDER_CATALOG.filter((c) => c.baseUrl && c.capabilities.includes("text")).map((c) => [c.provider, openaiCompatText(c.provider, c.baseUrl, { webSearch: c.provider === "perplexity" })])),
};
export const IMAGE_PROVIDERS: Record<string, ImageProvider> = {
  cloudflare: cloudflareImageProvider,
  gemini: geminiImageProvider,
  openai_compat: openaiCompatImageProvider,
  pollinations: pollinationsImageProvider,
  local_render: localRenderImageProvider,
  replicate: replicateImageProvider,
  fal: falImageProvider,
  fal_image: falImageProvider,
  stability: stabilityImageProvider,
  together_image: { name: "together_image", generate: (req, ctx) => openaiCompatImageProvider.generate(req, { ...ctx, extra: { baseUrl: "https://api.together.xyz/v1", ...ctx.extra } }) },
  custom_image: { name: "custom_image", generate: (req, ctx) => openaiCompatImageProvider.generate(req, ctx) },
};
export const VIDEO_PROVIDERS: Record<string, VideoProvider> = {
  local_ffmpeg: localFfmpegVideoProvider,
  replicate: replicateVideoProvider,
  fal: falVideoProvider,
  fal_video: falVideoProvider,
  custom_video: { name: "custom_video", generate: (req, ctx) => ((ctx.extra?.host as string) ?? "").toLowerCase().includes("fal") ? falVideoProvider.generate(req, ctx) : replicateVideoProvider.generate(req, ctx) },
};
export const VOICE_PROVIDERS: Record<string, VoiceProvider> = {
  azure_tts: azureTtsProvider,
  elevenlabs: elevenLabsProvider,
  google_tts: googleTtsProvider,
  silent: silentVoiceProvider,
  sarvam: sarvamVoiceProvider,
  openai_tts: openaiCompatSpeech("openai_tts", "https://api.openai.com/v1"),
  custom_voice: openaiCompatSpeech("custom_voice"),
};

export const STOCK_PROVIDERS: Record<string, StockProvider> = {
  pexels: pexelsProvider,
  pixabay: pixabayProvider,
};

/** Stock search has no built-in fallback: without a key the agent uses AI images or brand illustrations instead. */
const BUILTIN_DEFAULT: Partial<Record<Capability, string>> = { text: "template", image: "local_render", video: "local_ffmpeg", voice: "silent" };

/** Test hook: override providers. */
export const providerOverrides: Partial<Record<Capability, Record<string, unknown>>> = {};

function registry(cap: Capability): Record<string, unknown> {
  const base = cap === "text" ? TEXT_PROVIDERS : cap === "image" ? IMAGE_PROVIDERS : cap === "video" ? VIDEO_PROVIDERS : cap === "stock" ? STOCK_PROVIDERS : VOICE_PROVIDERS;
  return { ...base, ...(providerOverrides[cap] ?? {}) };
}

type Candidate = { config: AiProviderConfig | null; name: string };

async function candidates(cap: Capability): Promise<Candidate[]> {
  // The organisation's own keys come first, then the platform's shared keys (organizationId null).
  const configs = await prismaBase.aiProviderConfig.findMany({
    where: { capability: cap, enabled: true, OR: [{ organizationId: currentOrgId() }, { organizationId: null }] },
    orderBy: { priority: "asc" },
  });
  configs.sort((a, b) => Number(a.organizationId === null) - Number(b.organizationId === null) || a.priority - b.priority);
  // Keys added from Pro Studio (extra.proOnly) are reserved for Pro jobs, so everyday posts never spend them.
  const list: Candidate[] = configs.filter((c) => (c.extra as Record<string, unknown> | null)?.proOnly !== "true").map((c) => ({ config: c, name: c.provider }));
  // The offline/built-in provider is always the last resort (free, no key).
  const builtin = BUILTIN_DEFAULT[cap];
  if (builtin && !list.some((c) => c.name === builtin)) list.push({ config: null, name: builtin });
  return list;
}

export interface UsageStatus {
  dailyUsed: number;
  monthlyUsed: number;
  monthlyCostUsd: number;
}

/** Usage of one provider config. A key's own limits count every organisation's calls (scope "all"); "org" counts only the current one. */
export async function usageFor(providerId: string, scope: "all" | "org" = "all"): Promise<UsageStatus> {
  const dayStart = istNow().startOf("day").toJSDate();
  const monthStart = istNow().startOf("month").toJSDate();
  const db = scope === "all" ? prismaBase : prisma;
  const [daily, monthly] = await Promise.all([
    db.aiUsage.aggregate({ where: { providerId, success: true, createdAt: { gte: dayStart } }, _sum: { units: true } }),
    db.aiUsage.aggregate({ where: { providerId, success: true, createdAt: { gte: monthStart } }, _sum: { units: true, costUsd: true } }),
  ]);
  return { dailyUsed: daily._sum.units ?? 0, monthlyUsed: monthly._sum.units ?? 0, monthlyCostUsd: monthly._sum.costUsd ?? 0 };
}

/** Returns null if the provider may be used, otherwise the reason it may not. */
export async function blockReason(c: AiProviderConfig): Promise<string | null> {
  if (!c.isFree && !c.allowPaid) return `${c.label}: paid provider not authorised`;
  const u = await usageFor(c.id);
  if (c.dailyLimit != null && u.dailyUsed >= c.dailyLimit) return `${c.label}: daily limit ${c.dailyLimit} reached`;
  if (c.monthlyLimit != null && u.monthlyUsed >= c.monthlyLimit) return `${c.label}: monthly limit ${c.monthlyLimit} reached`;
  if (c.monthlyCostLimitUsd != null && u.monthlyCostUsd >= c.monthlyCostLimitUsd) return `${c.label}: monthly cost limit $${c.monthlyCostLimitUsd} reached`;
  if (c.organizationId === null) {
    // Shared paid keys bill the platform owner, so only the default organisation may use them.
    if (!c.isFree && currentOrgId() !== DEFAULT_ORG_ID) return `${c.label}: shared paid key is reserved for the platform owner`;
    const s = await platformAllowance();
    if (s.limit != null && s.used >= s.limit) return `${c.label}: this organisation's daily allowance of ${s.limit} shared AI calls is used up (add your own key in AI providers)`;
  }
  return null;
}

/** How many calls on the platform's shared keys the current organisation made today, and its daily cap (null = no cap). */
export async function platformAllowance(): Promise<{ used: number; limit: number | null }> {
  const org = await prismaBase.organization.findUnique({ where: { id: currentOrgId() }, select: { aiDailyLimit: true } });
  const limit = org?.aiDailyLimit ?? null;
  if (limit == null) return { used: 0, limit: null };
  const dayStart = istNow().startOf("day").toJSDate();
  const r = await prisma.aiUsage.aggregate({ where: { success: true, createdAt: { gte: dayStart }, provider: { organizationId: null } }, _sum: { units: true } });
  return { used: r._sum.units ?? 0, limit };
}

function ctxFor(c: AiProviderConfig | null): ProviderContext {
  if (!c) return {};
  return {
    apiKey: c.encryptedApiKey ? decrypt(c.encryptedApiKey) : undefined,
    model: c.model ?? undefined,
    extra: (c.extra as Record<string, unknown>) ?? undefined,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Rate-limit (429) or overload (503) errors that a short wait can fix. Daily quotas are not retried: the next provider is used. */
export function retryDelayMs(msg: string, attempt: number): number | null {
  if (!/HTTP (429|503)|RESOURCE_EXHAUSTED|UNAVAILABLE|rate.?limit|overloaded/i.test(msg)) return null;
  if (/per ?day|PerDay|daily/i.test(msg)) return null;
  const hinted = msg.match(/retry(?:Delay|-after)?["':\s]*"?(\d+(?:\.\d+)?)s/i)?.[1];
  const base = hinted ? Number(hinted) * 1000 : 2000 * 3 ** attempt;
  return Math.min(base, 20_000) + Math.floor(Math.random() * 500);
}

/** Calls a provider, waiting and retrying up to twice on rate-limit or overload errors (exponential backoff). */
async function withBackoff<R>(fn: () => Promise<R>): Promise<R> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const wait = attempt < 2 ? retryDelayMs((err as Error).message ?? "", attempt) : null;
      if (wait == null || process.env.NODE_ENV === "test") throw err;
      await sleep(wait);
    }
  }
}

async function run<R extends { model: string; costUsd?: number }>(
  cap: Capability,
  purpose: string,
  call: (provider: unknown, ctx: ProviderContext, name: string) => Promise<R>,
  opts: { requireWebSearch?: boolean; requireVision?: boolean; allowBuiltin?: boolean } = {},
): Promise<R & { provider: string }> {
  const reasons: string[] = [];
  const reg = registry(cap);
  for (const cand of await candidates(cap)) {
    const provider = reg[cand.name] as (TextProvider & ImageProvider) | undefined;
    if (!provider) { reasons.push(`${cand.name}: not implemented`); continue; }
    if (opts.allowBuiltin === false && (!cand.config || cand.name === BUILTIN_DEFAULT[cap])) continue;
    if (opts.requireWebSearch && !(provider as TextProvider).supportsWebSearch) { reasons.push(`${cand.name}: no web search`); continue; }
    if (opts.requireVision && !(provider as TextProvider).supportsVision) { reasons.push(`${cand.name}: cannot look at pictures`); continue; }
    if (cand.config) {
      const blocked = await blockReason(cand.config);
      if (blocked) {
        reasons.push(blocked);
        await notify({
          event: "ai_failure",
          severity: "warning",
          title: `AI quota: ${cand.config.label}`,
          body: `${blocked}. The system is switching to the next authorised provider.`,
          dedupeKey: `quota:${cand.config.id}:${istNow().toFormat("yyyy-MM-dd")}`,
        });
        continue;
      }
    }
    const started = Date.now();
    try {
      const result = await withBackoff(() => call(provider, ctxFor(cand.config), cand.name));
      const r = result as R & { inputTokens?: number; outputTokens?: number };
      await prisma.aiUsage.create({
        data: {
          providerId: cand.config?.id, capability: cap, providerName: cand.name, model: r.model, purpose,
          inputTokens: r.inputTokens, outputTokens: r.outputTokens,
          costUsd: r.costUsd ?? cand.config?.costPerUnitUsd ?? 0, success: true,
        },
      });
      logger.debug({ cap, provider: cand.name, purpose, ms: Date.now() - started }, "ai call ok");
      return { ...result, provider: cand.name };
    } catch (err) {
      const msg = err instanceof ProviderError ? err.message : (err as Error).message;
      reasons.push(msg);
      logger.warn({ cap, provider: cand.name, purpose, err: msg }, "ai provider failed, trying fallback");
      await prisma.aiUsage.create({
        data: { providerId: cand.config?.id, capability: cap, providerName: cand.name, purpose, units: 0, success: false, error: msg.slice(0, 500) },
      });
    }
  }
  throw new AiUnavailableError(cap, reasons);
}

export const ai = {
  async text<T>(req0: TextRequest<T>): Promise<TextResult<T> & { provider: string }> {
    // Research answers are cached (default 24 h) so a quota error never repeats work done recently.
    const cacheKey = req0.cacheTtlHours ? `ai:${currentOrgId()}:${sha256(`${req0.purpose}|${req0.system}|${req0.prompt}`)}` : null;
    if (cacheKey) {
      const hit = await prismaBase.aiCache.findUnique({ where: { key: cacheKey } });
      if (hit && hit.expiresAt > new Date()) return hit.value as unknown as TextResult<T> & { provider: string };
    }
    const result = await ai.textUncached(req0);
    if (cacheKey) {
      const value = { text: result.text, json: result.json, model: result.model, provider: result.provider, citations: result.citations } as object;
      const expiresAt = new Date(Date.now() + req0.cacheTtlHours! * 3600_000);
      await prismaBase.aiCache.upsert({ where: { key: cacheKey }, create: { key: cacheKey, value, expiresAt }, update: { value, expiresAt } }).catch(() => null);
    }
    return result;
  },
  async textUncached<T>(req0: TextRequest<T>): Promise<TextResult<T> & { provider: string }> {
    // Prompts mention the first school's town; other organizations get their own (no change for PM Modern Academy).
    const place = await currentPlace();
    const fb = req0.templateFallback;
    const req: TextRequest<T> = { ...req0, system: localize(req0.system, place), prompt: localize(req0.prompt, place), templateFallback: fb ? () => localizeDeep(fb(), place) : undefined };
    return run("text", req.purpose, (p, ctx) => (p as TextProvider).generate(req, ctx), {
      requireWebSearch: req.webSearch,
      requireVision: !!req.images?.length,
      allowBuiltin: !!req.templateFallback,
    });
  },
  /** allowBuiltin: false skips the local brand-illustration fallback (used when stock photos come next). */
  async image(req0: ImageRequest, opts: { allowBuiltin?: boolean } = {}): Promise<BinaryResult & { provider: string }> {
    const req = { ...req0, prompt: localize(req0.prompt, await currentPlace()) };
    return run("image", req.purpose, (p, ctx) => (p as ImageProvider).generate(req, ctx), { allowBuiltin: opts.allowBuiltin });
  },
  video(req: VideoRequest): Promise<BinaryResult & { provider: string }> {
    return run("video", req.purpose, (p, ctx) => (p as VideoProvider).generate(req, ctx));
  },
  voice(req: VoiceRequest): Promise<BinaryResult & { provider: string }> {
    return run("voice", req.purpose, (p, ctx) => (p as VoiceProvider).synthesize(req, ctx));
  },
  stock(req: StockRequest): Promise<StockResult & { provider: string }> {
    return run("stock", req.purpose, (p, ctx) => (p as StockProvider).search(req, ctx));
  },
};

/** Lightweight connectivity check used by the provider settings screen. */
export async function testProvider(id: string): Promise<{ ok: boolean; message: string }> {
  const c = await prismaBase.aiProviderConfig.findUnique({ where: { id } });
  if (!c || (c.organizationId !== null && c.organizationId !== currentOrgId())) return { ok: false, message: "Provider not found" };
  const cap = c.capability as Capability;
  const provider = registry(cap)[c.provider];
  if (!provider) return { ok: false, message: "Provider not implemented" };
  try {
    if (cap === "text") {
      const r = await (provider as TextProvider).generate({ purpose: "test", system: "Reply with OK.", prompt: "Say OK", maxTokens: 64, effort: "low" }, ctxFor(c));
      return { ok: true, message: `Responded (${r.model}): ${r.text.slice(0, 40)}` };
    }
    if (cap === "image") {
      const r = await (provider as ImageProvider).generate({ purpose: "test", prompt: "a simple blue gradient", width: 512, height: 512 }, ctxFor(c));
      return { ok: true, message: `Image ${r.data.length} bytes (${r.model})` };
    }
    if (cap === "stock") {
      const r = await (provider as StockProvider).search({ purpose: "test", query: "students reading books", kind: "photo", orientation: "portrait" }, ctxFor(c));
      return { ok: true, message: `Found a photo by ${r.author} (${r.source}, ${Math.round(r.data.length / 1024)} KB)` };
    }
    if (cap === "voice" && c.isFree) {
      const r = await (provider as VoiceProvider).synthesize({ purpose: "test", text: "Namaste. Welcome to PM Modern Academy.", language: "en" }, ctxFor(c));
      return { ok: true, message: `Voice ${r.model}: ${Math.round(r.data.length / 1024)} KB of audio` };
    }
    return { ok: true, message: "Configuration saved (paid video/voice are verified on first use to avoid cost)" };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}
