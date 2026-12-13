import { prisma } from "../lib/db.js";
import { decrypt } from "../lib/crypto.js";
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
import { elevenLabsProvider, googleTtsProvider, silentVoiceProvider } from "./providers/voice.js";
import { localRenderImageProvider } from "../creative/illustration.js";
import { localFfmpegVideoProvider } from "../creative/reel.js";
import {
  AiUnavailableError, ProviderError,
  type BinaryResult, type Capability, type ImageProvider, type ImageRequest, type ProviderContext,
  type TextProvider, type TextRequest, type TextResult, type VideoProvider, type VideoRequest, type VoiceProvider, type VoiceRequest,
} from "./types.js";

export const TEXT_PROVIDERS: Record<string, TextProvider> = {
  anthropic: anthropicProvider,
  gemini: geminiTextProvider,
  template: templateTextProvider,
};
export const IMAGE_PROVIDERS: Record<string, ImageProvider> = {
  cloudflare: cloudflareImageProvider,
  gemini: geminiImageProvider,
  openai_compat: openaiCompatImageProvider,
  pollinations: pollinationsImageProvider,
  local_render: localRenderImageProvider,
};
export const VIDEO_PROVIDERS: Record<string, VideoProvider> = {
  local_ffmpeg: localFfmpegVideoProvider,
  replicate: replicateVideoProvider,
};
export const VOICE_PROVIDERS: Record<string, VoiceProvider> = {
  elevenlabs: elevenLabsProvider,
  google_tts: googleTtsProvider,
  silent: silentVoiceProvider,
};

const BUILTIN_DEFAULT: Record<Capability, string> = { text: "template", image: "local_render", video: "local_ffmpeg", voice: "silent" };

/** Test hook: override providers. */
export const providerOverrides: Partial<Record<Capability, Record<string, unknown>>> = {};

function registry(cap: Capability): Record<string, unknown> {
  const base = cap === "text" ? TEXT_PROVIDERS : cap === "image" ? IMAGE_PROVIDERS : cap === "video" ? VIDEO_PROVIDERS : VOICE_PROVIDERS;
  return { ...base, ...(providerOverrides[cap] ?? {}) };
}

type Candidate = { config: AiProviderConfig | null; name: string };

async function candidates(cap: Capability): Promise<Candidate[]> {
  const configs = await prisma.aiProviderConfig.findMany({ where: { capability: cap, enabled: true }, orderBy: { priority: "asc" } });
  const list: Candidate[] = configs.map((c) => ({ config: c, name: c.provider }));
  // The offline/built-in provider is always the last resort (free, no key).
  if (!list.some((c) => c.name === BUILTIN_DEFAULT[cap])) list.push({ config: null, name: BUILTIN_DEFAULT[cap] });
  return list;
}

export interface UsageStatus {
  dailyUsed: number;
  monthlyUsed: number;
  monthlyCostUsd: number;
}

export async function usageFor(providerId: string): Promise<UsageStatus> {
  const dayStart = istNow().startOf("day").toJSDate();
  const monthStart = istNow().startOf("month").toJSDate();
  const [daily, monthly] = await Promise.all([
    prisma.aiUsage.aggregate({ where: { providerId, success: true, createdAt: { gte: dayStart } }, _sum: { units: true } }),
    prisma.aiUsage.aggregate({ where: { providerId, success: true, createdAt: { gte: monthStart } }, _sum: { units: true, costUsd: true } }),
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
  return null;
}

function ctxFor(c: AiProviderConfig | null): ProviderContext {
  if (!c) return {};
  return {
    apiKey: c.encryptedApiKey ? decrypt(c.encryptedApiKey) : undefined,
    model: c.model ?? undefined,
    extra: (c.extra as Record<string, unknown>) ?? undefined,
  };
}

async function run<R extends { model: string; costUsd?: number }>(
  cap: Capability,
  purpose: string,
  call: (provider: unknown, ctx: ProviderContext, name: string) => Promise<R>,
  opts: { requireWebSearch?: boolean; allowBuiltin?: boolean } = {},
): Promise<R & { provider: string }> {
  const reasons: string[] = [];
  const reg = registry(cap);
  for (const cand of await candidates(cap)) {
    const provider = reg[cand.name] as (TextProvider & ImageProvider) | undefined;
    if (!provider) { reasons.push(`${cand.name}: not implemented`); continue; }
    if (!cand.config && opts.allowBuiltin === false) continue;
    if (opts.requireWebSearch && !(provider as TextProvider).supportsWebSearch) { reasons.push(`${cand.name}: no web search`); continue; }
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
      const result = await call(provider, ctxFor(cand.config), cand.name);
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
  text<T>(req: TextRequest<T>): Promise<TextResult<T> & { provider: string }> {
    return run("text", req.purpose, (p, ctx) => (p as TextProvider).generate(req, ctx), {
      requireWebSearch: req.webSearch,
      allowBuiltin: !!req.templateFallback,
    });
  },
  image(req: ImageRequest): Promise<BinaryResult & { provider: string }> {
    return run("image", req.purpose, (p, ctx) => (p as ImageProvider).generate(req, ctx));
  },
  video(req: VideoRequest): Promise<BinaryResult & { provider: string }> {
    return run("video", req.purpose, (p, ctx) => (p as VideoProvider).generate(req, ctx));
  },
  voice(req: VoiceRequest): Promise<BinaryResult & { provider: string }> {
    return run("voice", req.purpose, (p, ctx) => (p as VoiceProvider).synthesize(req, ctx));
  },
};

/** Lightweight connectivity check used by the provider settings screen. */
export async function testProvider(id: string): Promise<{ ok: boolean; message: string }> {
  const c = await prisma.aiProviderConfig.findUnique({ where: { id } });
  if (!c) return { ok: false, message: "Provider not found" };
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
    return { ok: true, message: "Configuration saved (video/voice are verified on first use to avoid cost)" };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}
