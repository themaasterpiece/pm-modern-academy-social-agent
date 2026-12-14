/** What the dashboard shows when adding a provider. Free/paid is a default the admin can change. */
export interface CatalogEntry {
  provider: string;
  name: string;
  capabilities: ("text" | "image" | "video" | "voice" | "stock")[];
  needsKey: boolean;
  extraFields?: { key: string; label: string; required?: boolean }[];
  defaultModel?: Record<string, string>;
  isFreeDefault: boolean;
  costHint: string;
  signupUrl?: string;
  notes?: string;
}

export const PROVIDER_CATALOG: CatalogEntry[] = [
  { provider: "anthropic", name: "Claude (Anthropic)", capabilities: ["text"], needsKey: true, defaultModel: { text: "claude-opus-5-5" }, isFreeDefault: false, costHint: "Paid: about $4 per million input tokens and $20 per million output tokens (Claude Opus 5.5). A typical caption costs well under $0.01.", signupUrl: "https://console.anthropic.com/", notes: "Best quality captions, strategy and competitor research (web search)." },
  { provider: "gemini", name: "Google Gemini", capabilities: ["text", "image"], needsKey: true, defaultModel: { text: "gemini-3.5-flash-lite", image: "gemini-2.5-flash-image" }, isFreeDefault: true, costHint: "Captions: free tier with daily limits. Images: free only while Google offers a free image quota on keys without billing (about $0.04 per image with billing). Use a Google project WITHOUT billing so it can never charge.", signupUrl: "https://aistudio.google.com/apikey" },
  { provider: "cloudflare", name: "Cloudflare Workers AI", capabilities: ["image"], needsKey: true, extraFields: [{ key: "accountId", label: "Cloudflare account ID", required: true }], defaultModel: { image: "@cf/black-forest-labs/flux-2-klein-9b" }, isFreeDefault: true, costHint: "Free daily allowance of 10,000 neurons: about 6 FLUX.2 klein images or 100+ FLUX.1 schnell images a day. Set a daily limit so it never goes over.", signupUrl: "https://dash.cloudflare.com/profile/api-tokens", notes: "Models: @cf/black-forest-labs/flux-2-klein-9b (best free quality), @cf/black-forest-labs/flux-1-schnell (fast, many per day), @cf/leonardo/lucid-origin (photographic, about 2 a day)." },
  { provider: "openai_compat", name: "OpenAI-compatible image API", capabilities: ["image"], needsKey: true, extraFields: [{ key: "baseUrl", label: "Base URL (e.g. https://api.openai.com/v1)", required: true }], defaultModel: { image: "gpt-image-1" }, isFreeDefault: false, costHint: "Usually paid per image." },
  { provider: "pollinations", name: "Pollinations (no key)", capabilities: ["image"], needsKey: false, isFreeDefault: true, costHint: "Free, no account. Quality and uptime vary." },
  { provider: "replicate", name: "Replicate (AI video)", capabilities: ["video"], needsKey: true, defaultModel: { video: "minimax/video-01" }, isFreeDefault: false, costHint: "Paid per video (often $0.25 to $1+).", signupUrl: "https://replicate.com/account/api-tokens" },
  { provider: "azure_tts", name: "Microsoft Azure AI Speech", capabilities: ["voice"], needsKey: true, extraFields: [{ key: "region", label: "Region (e.g. centralindia)", required: true }, { key: "voice_en", label: "English voice (default en-IN-NeerjaNeural)" }, { key: "voice_hi", label: "Hindi voice (default hi-IN-SwaraNeural)" }], isFreeDefault: true, costHint: "Free F0 tier: 0.5 million characters a month (hundreds of Reel voiceovers). Commercial use allowed.", signupUrl: "https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices", notes: "Natural Indian English and Hindi neural voices. Recommended for voiceovers." },
  { provider: "elevenlabs", name: "ElevenLabs voice", capabilities: ["voice"], needsKey: true, extraFields: [{ key: "voiceId", label: "Voice ID" }], isFreeDefault: false, costHint: "Paid plan needed: the free plan does not allow commercial use and requires attribution in every post.", signupUrl: "https://elevenlabs.io/app/settings/api-keys" },
  { provider: "pexels", name: "Pexels (stock photos and videos)", capabilities: ["stock"], needsKey: true, isFreeDefault: true, costHint: "Free: 200 requests an hour, 20,000 a month. Free for commercial use.", signupUrl: "https://www.pexels.com/api/new/", notes: "Real photos and portrait video clips. Reels are built from these clips. Always labelled as representative, never as PM Modern Academy." },
  { provider: "pixabay", name: "Pixabay (stock photos and videos)", capabilities: ["stock"], needsKey: true, isFreeDefault: true, costHint: "Free: 100 requests a minute. Free for commercial use.", signupUrl: "https://pixabay.com/api/docs/", notes: "Second source of photos and clips." },
  { provider: "google_tts", name: "Google Cloud Text-to-Speech", capabilities: ["voice"], needsKey: true, isFreeDefault: false, costHint: "Free monthly quota, but the Google project needs billing enabled, so it is treated as paid.", notes: "Supports hi-IN and en-IN voices." },
  { provider: "template", name: "Built-in templates", capabilities: ["text"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },
  { provider: "local_render", name: "Built-in brand illustrations", capabilities: ["image"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },
  { provider: "local_ffmpeg", name: "Built-in FFmpeg Reel engine", capabilities: ["video"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },
  { provider: "silent", name: "No voiceover", capabilities: ["voice"], needsKey: false, isFreeDefault: true, costHint: "Free." },
];

export const BUILTIN_PROVIDERS = new Set(["template", "local_render", "local_ffmpeg", "silent"]);
