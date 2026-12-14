import { httpJson, httpRaw } from "../http.js";
import { ProviderError, type BinaryResult, type ProviderContext, type VoiceProvider, type VoiceRequest } from "../types.js";

export const elevenLabsProvider: VoiceProvider = {
  name: "elevenlabs",
  async synthesize(req: VoiceRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("elevenlabs", "API key not configured", false);
    const voiceId = (ctx.extra?.voiceId as string) || "21m00Tcm4TlvDq8ikWAM";
    const model = ctx.model || "eleven_multilingual_v2";
    const res = await httpRaw("elevenlabs", `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": ctx.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text: req.text, model_id: model }),
    });
    return { data: Buffer.from(await res.arrayBuffer()), mimeType: "audio/mpeg", model };
  },
};

export const googleTtsProvider: VoiceProvider = {
  name: "google_tts",
  async synthesize(req: VoiceRequest, ctx: ProviderContext): Promise<BinaryResult> {
    if (!ctx.apiKey) throw new ProviderError("google_tts", "API key not configured", false);
    const languageCode = req.language === "hi" ? "hi-IN" : "en-IN";
    const name = (ctx.extra?.[`voice_${languageCode}`] as string) || (req.language === "hi" ? "hi-IN-Neural2-A" : "en-IN-Neural2-A");
    const json = await httpJson<{ audioContent?: string }>("google_tts", `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(ctx.apiKey)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: { text: req.text }, voice: { languageCode, name }, audioConfig: { audioEncoding: "MP3", speakingRate: 0.98 } }),
    });
    if (!json.audioContent) throw new ProviderError("google_tts", "No audio returned", true);
    return { data: Buffer.from(json.audioContent, "base64"), mimeType: "audio/mpeg", model: name };
  },
};

/** No voiceover: the reel engine uses a silent track. */
export const silentVoiceProvider: VoiceProvider = {
  name: "silent",
  async synthesize(): Promise<BinaryResult> {
    return { data: Buffer.alloc(0), mimeType: "audio/silent", model: "silent" };
  },
};

/** Default Azure neural voices: natural Indian English and Hindi. */
export const AZURE_VOICES = { en: "en-IN-NeerjaNeural", hi: "hi-IN-SwaraNeural", hinglish: "hi-IN-SwaraNeural" } as const;

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/**
 * Microsoft Azure AI Speech (neural text-to-speech). The free F0 tier includes 0.5 million characters a month,
 * enough for hundreds of Reel voiceovers, with commercial use allowed.
 */
export const azureTtsProvider: VoiceProvider = {
  name: "azure_tts",
  async synthesize(req: VoiceRequest, ctx: ProviderContext): Promise<BinaryResult> {
    const region = (ctx.extra?.region as string | undefined)?.trim();
    if (!ctx.apiKey || !region) throw new ProviderError("azure_tts", "Speech key or region not configured", false);
    const voice = (ctx.extra?.[`voice_${req.language}`] as string) || AZURE_VOICES[req.language];
    const lang = voice.slice(0, 5);
    const rate = (ctx.extra?.rate as string) || "-4%";
    // Optional speaking style (only some voices support styles, so none by default).
    const style = ctx.extra?.style as string | undefined;
    const spoken = `<prosody rate="${xmlEsc(rate)}">${xmlEsc(req.text.slice(0, 3000))}</prosody>`;
    const inner = style ? `<mstts:express-as style="${xmlEsc(style)}">${spoken}</mstts:express-as>` : spoken;
    const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${lang}"><voice name="${xmlEsc(voice)}">${inner}</voice></speak>`;
    const base = (ctx.extra?.baseUrl as string) || `https://${region}.tts.speech.microsoft.com`;
    const res = await httpRaw("azure_tts", `${base}/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": ctx.apiKey,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-48khz-192kbitrate-mono-mp3",
        "User-Agent": "pmma-social-agent",
      },
      body: ssml,
    });
    const data = Buffer.from(await res.arrayBuffer());
    if (!data.length) throw new ProviderError("azure_tts", "Empty audio returned", true);
    return { data, mimeType: "audio/mpeg", model: voice, costUsd: 0 };
  },
};
