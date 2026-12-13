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
