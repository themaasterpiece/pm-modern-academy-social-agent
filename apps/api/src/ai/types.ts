import type { z } from "zod";

export type Capability = "text" | "image" | "video" | "voice";

export interface ProviderContext {
  apiKey?: string;
  model?: string;
  extra?: Record<string, unknown>;
}

export interface TextRequest<T = unknown> {
  purpose: string;
  system: string;
  prompt: string;
  maxTokens?: number;
  /** When set, the provider must return JSON matching this schema. */
  schema?: z.ZodType<T>;
  /** Allow the provider to search the web (research). Only some providers support it. */
  webSearch?: boolean;
  effort?: "low" | "medium" | "high";
  /** Deterministic fallback used by the offline "template" provider (no AI key needed). */
  templateFallback?: () => T;
}

export interface TextResult<T = unknown> {
  text: string;
  json?: T;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  citations?: { url: string; title?: string }[];
}

export interface ImageRequest {
  purpose: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  seed?: number;
}

export interface BinaryResult {
  data: Buffer;
  mimeType: string;
  model: string;
  costUsd?: number;
}

export interface VideoRequest {
  purpose: string;
  prompt: string;
  /** Optional source image for image-to-video. */
  image?: Buffer;
  durationSec: number;
  width: number;
  height: number;
}

export interface VoiceRequest {
  purpose: string;
  text: string;
  language: "en" | "hi" | "hinglish";
}

export interface TextProvider {
  name: string;
  supportsWebSearch?: boolean;
  generate<T>(req: TextRequest<T>, ctx: ProviderContext): Promise<TextResult<T>>;
}
export interface ImageProvider {
  name: string;
  generate(req: ImageRequest, ctx: ProviderContext): Promise<BinaryResult>;
}
export interface VideoProvider {
  name: string;
  generate(req: VideoRequest, ctx: ProviderContext): Promise<BinaryResult>;
}
export interface VoiceProvider {
  name: string;
  synthesize(req: VoiceRequest, ctx: ProviderContext): Promise<BinaryResult>;
}

export class ProviderError extends Error {
  constructor(public provider: string, message: string, public retryable = true, public status?: number) {
    super(`[${provider}] ${message}`);
  }
}

export class AiUnavailableError extends Error {
  constructor(public capability: Capability, public reasons: string[]) {
    super(`No ${capability} provider available: ${reasons.join("; ")}`);
  }
}
