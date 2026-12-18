import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ai } from "../ai/router.js";
import { prismaBase } from "../lib/db.js";
import { decrypt } from "../lib/crypto.js";
import { currentOrgId } from "../lib/tenant.js";
import { logger } from "../lib/logger.js";
import { probeDuration } from "../creative/reel.js";

/** A spoken word and when it is heard (seconds from the start of the voiceover). */
export interface WordTime { text: string; start: number; end: number }
export interface Voiceover { audio: Buffer; mimeType: string; durationSec: number; words: WordTime[]; provider: string; timing: "exact" | "estimated" }

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Azure Speech SDK: same voices as the REST call, plus exact word-boundary timings for subtitles. */
async function azureWithTimings(text: string, voice: string, key: string, region: string, rate: string): Promise<{ audio: Buffer; words: WordTime[] }> {
  const sdk = await import("microsoft-cognitiveservices-speech-sdk");
  const config = sdk.SpeechConfig.fromSubscription(key, region);
  config.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Audio48Khz192KBitRateMonoMp3;
  const synth = new sdk.SpeechSynthesizer(config, null as unknown as undefined);
  const words: WordTime[] = [];
  synth.wordBoundary = (_s, e) => {
    if (e.boundaryType !== sdk.SpeechSynthesisBoundaryType.Word) return;
    const start = e.audioOffset / 1e7;
    words.push({ text: e.text, start, end: start + e.duration / 1e7 });
  };
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.slice(0, 5)}"><voice name="${xmlEsc(voice)}"><prosody rate="${xmlEsc(rate)}">${xmlEsc(text.slice(0, 3000))}</prosody></voice></speak>`;
  const audio = await new Promise<Buffer>((resolve, reject) => {
    const timer = setTimeout(() => { synth.close(); reject(new Error("Azure Speech timed out")); }, 90_000);
    synth.speakSsmlAsync(ssml, (r) => {
      clearTimeout(timer);
      synth.close();
      if (r.reason === sdk.ResultReason.SynthesizingAudioCompleted) resolve(Buffer.from(r.audioData));
      else reject(new Error(r.errorDetails || "Azure Speech failed"));
    }, (e) => { clearTimeout(timer); synth.close(); reject(new Error(String(e))); });
  });
  return { audio, words };
}

/** Spreads words over the audio by length when the voice provider gives no timings. */
export function estimateWordTimes(text: string, durationSec: number): WordTime[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const weight = (w: string) => Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, "").length) + (/[.,!?;:।]$/.test(w) ? 3 : 0);
  const total = tokens.reduce((a, w) => a + weight(w), 0) || 1;
  const usable = Math.max(0.5, durationSec - 0.3);
  let t = 0.15;
  return tokens.map((w) => {
    const d = (weight(w) / total) * usable;
    const out = { text: w.replace(/[.,!?;:।]+$/, ""), start: t, end: t + d * 0.92 };
    t += d;
    return out;
  });
}

async function duration(audio: Buffer): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), "vo-"));
  try {
    const f = path.join(dir, "a.bin");
    await writeFile(f, audio);
    return await probeDuration(f);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Voiceover with word timings: Azure SDK when Azure Speech is set up, otherwise the configured voice provider with estimated timings. */
export async function synthesizeVoiceover(text: string, language: "en" | "hi" | "hinglish", voices: { en: string; hi: string }): Promise<Voiceover> {
  const az = await prismaBase.aiProviderConfig.findFirst({
    where: { provider: "azure_tts", enabled: true, encryptedApiKey: { not: null }, OR: [{ organizationId: currentOrgId() }, { organizationId: null }] },
    orderBy: [{ organizationId: "desc" }, { priority: "asc" }],
  });
  const extra = (az?.extra as Record<string, string> | null) ?? {};
  if (az && extra.region && process.env.NODE_ENV !== "test") {
    try {
      const voice = language === "en" ? voices.en : voices.hi;
      const r = await azureWithTimings(text, voice, decrypt(az.encryptedApiKey!), extra.region, extra.rate || "-4%");
      const durationSec = await duration(r.audio);
      return { audio: r.audio, mimeType: "audio/mpeg", durationSec, words: r.words.length ? r.words : estimateWordTimes(text, durationSec), provider: "azure_tts", timing: r.words.length ? "exact" : "estimated" };
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "Azure Speech SDK failed, using the voice provider without timings");
    }
  }
  const v = await ai.voice({ purpose: "pro:voice", text, language });
  if (!v.data.length) return { audio: Buffer.alloc(0), mimeType: "audio/silent", durationSec: 0, words: [], provider: v.provider, timing: "estimated" };
  const durationSec = await duration(v.data);
  return { audio: v.data, mimeType: v.mimeType, durationSec, words: estimateWordTimes(text, durationSec), provider: v.provider, timing: "estimated" };
}
