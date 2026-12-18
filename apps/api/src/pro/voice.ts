import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ai, blockReason } from "../ai/router.js";
import { prisma, prismaBase } from "../lib/db.js";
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

// ── Sarvam Bulbul (made in India; the most natural Hindi and Indian-English voices) ──

/** ₹ per character (Sarvam pay-as-you-go, Dec 2026: v4 Flash ₹20 and v3 ₹30 per 10,000 characters) and ₹ per US$. */
const SARVAM_INR_PER_CHAR: Record<string, number> = { "bulbul:v4-flash": 20 / 10_000, "bulbul:v3": 30 / 10_000 };
const INR_PER_USD = 92.3;

/** Splits a script into sentences (each ≤ 450 characters) so every sentence's start time is exact. */
export function sentences(text: string): string[] {
  const parts = text.replace(/\s+/g, " ").trim().match(/[^.!?।]+[.!?।]*["')]*\s*/g) ?? [];
  const out: string[] = [];
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    if (p.length <= 450) { out.push(p); continue; }
    let cur = "";
    for (const w of p.split(" ")) { if ((cur + " " + w).length > 450) { out.push(cur.trim()); cur = ""; } cur += ` ${w}`; }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

interface Pcm { fmt: Buffer; data: Buffer; byteRate: number }

/** Reads a PCM WAV (the format Sarvam returns) into its fmt chunk and samples. */
export function readWav(buf: Buffer): Pcm {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("Not a WAV file");
  let off = 12;
  let fmt: Buffer | null = null;
  let data: Buffer | null = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    if (id === "data" && (size === 0 || size === 0xffffffff || off + 8 + size > buf.length)) size = buf.length - off - 8;
    if (id === "fmt ") fmt = buf.subarray(off + 8, off + 8 + size);
    if (id === "data") data = buf.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size % 2);
  }
  if (!fmt || !data) throw new Error("WAV without fmt or data");
  return { fmt, data, byteRate: fmt.readUInt32LE(8) };
}

/** Joins PCM WAVs of the same format, with a short pause between them. */
export function joinWav(parts: Pcm[], gapSec: number): Buffer {
  const { fmt, byteRate } = parts[0];
  const align = fmt.readUInt16LE(12) || 2;
  const gap = Buffer.alloc(Math.round((byteRate * gapSec) / align) * align);
  const body = Buffer.concat(parts.flatMap((p, i) => (i ? [gap, p.data] : [p.data])));
  const head = Buffer.alloc(12 + 8 + fmt.length + 8);
  head.write("RIFF", 0, "ascii"); head.writeUInt32LE(head.length - 8 + body.length, 4); head.write("WAVE", 8, "ascii");
  head.write("fmt ", 12, "ascii"); head.writeUInt32LE(fmt.length, 16); fmt.copy(head, 20);
  head.write("data", 20 + fmt.length, "ascii"); head.writeUInt32LE(body.length, 24 + fmt.length);
  return Buffer.concat([head, body]);
}

export interface VoiceChoice { voiceProvider?: "auto" | "sarvam" | "azure"; voiceEn: string; voiceHi: string; sarvamModel?: string; sarvamVoiceEn?: string; sarvamVoiceHi?: string }

async function sarvamConfig() {
  const rows = await prismaBase.aiProviderConfig.findMany({
    where: { provider: "sarvam", enabled: true, encryptedApiKey: { not: null }, OR: [{ organizationId: currentOrgId() }, { organizationId: null }] },
    orderBy: [{ organizationId: "desc" }, { priority: "asc" }],
  });
  for (const c of rows) if (!(await blockReason(c))) return c;
  return null;
}

const GAP_SEC = 0.18;

/** Sarvam Bulbul voiceover, one request per sentence, so subtitles start exactly with each sentence. */
async function sarvamVoiceover(text: string, language: "en" | "hi" | "hinglish", choice: VoiceChoice): Promise<Voiceover | null> {
  const c = await sarvamConfig();
  if (!c) return null;
  const extra = (c.extra as Record<string, string> | null) ?? {};
  const model = choice.sarvamModel || c.model || "bulbul:v4-flash";
  const v4 = model.startsWith("bulbul:v4");
  const speaker = language === "en" ? (choice.sarvamVoiceEn || (v4 ? "ritu_en_reels" : "ishita")) : (choice.sarvamVoiceHi || (v4 ? "ritu_hi_reels" : "ishita"));
  const key = decrypt(c.encryptedApiKey!);
  const parts: Pcm[] = [];
  const words: WordTime[] = [];
  let t = 0;
  const list = sentences(text);
  for (const line of list) {
    const res = await fetch("https://api.sarvam.ai/text-to-speech", {
      method: "POST", signal: AbortSignal.timeout(60_000),
      headers: { "api-subscription-key": key, "content-type": "application/json" },
      body: JSON.stringify({ text: line, language_code: language === "en" ? "en-IN" : "hi-IN", model, speaker, pace: Number(extra.pace) || 1, speech_sample_rate: 44100, output_audio_codec: "wav" }),
    });
    if (!res.ok) throw new Error(`Sarvam HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as { audios?: string[] };
    if (!json.audios?.length) throw new Error("Sarvam returned no audio");
    const pcm = readWav(Buffer.concat(json.audios.map((a) => Buffer.from(a, "base64"))));
    if (parts.length) t += GAP_SEC;
    const dur = pcm.data.length / pcm.byteRate;
    words.push(...estimateWordTimes(line, dur).map((w) => ({ ...w, start: w.start + t, end: w.end + t })));
    t += dur;
    parts.push(pcm);
  }
  if (!parts.length) return null;
  const chars = list.reduce((a, l) => a + l.length, 0);
  const costUsd = (chars * (SARVAM_INR_PER_CHAR[model] ?? SARVAM_INR_PER_CHAR["bulbul:v3"])) / INR_PER_USD;
  await prisma.aiUsage.create({ data: { providerId: c.id, capability: "voice", providerName: "sarvam", model: `${model} ${speaker}`, purpose: "pro:voice", costUsd, success: true } });
  return { audio: joinWav(parts, GAP_SEC), mimeType: "audio/wav", durationSec: t, words, provider: "sarvam", timing: "estimated" };
}

/**
 * Voiceover with word timings. "auto" (default): Sarvam Bulbul when its key is set up and allowed (best Indian voices,
 * about ₹1 a Reel), otherwise Azure Speech with exact word timings (free tier), otherwise the configured voice provider.
 */
export async function synthesizeVoiceover(text: string, language: "en" | "hi" | "hinglish", choice: VoiceChoice): Promise<Voiceover> {
  const pref = choice.voiceProvider ?? "auto";
  if (pref !== "azure" && process.env.NODE_ENV !== "test") {
    try {
      const v = await sarvamVoiceover(text, language, choice);
      if (v) return v;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "Sarvam voiceover failed, using Azure");
      await prisma.aiUsage.create({ data: { capability: "voice", providerName: "sarvam", purpose: "pro:voice", success: false, error: (err as Error).message.slice(0, 300) } }).catch(() => undefined);
    }
  }
  const voices = { en: choice.voiceEn, hi: choice.voiceHi };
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
