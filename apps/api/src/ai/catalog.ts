/** What the dashboard shows when adding a provider. Free/paid is a default the admin can change. */
export interface CatalogEntry {
  provider: string;
  name: string;
  capabilities: ("text" | "image" | "video" | "voice")[];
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
  { provider: "gemini", name: "Google Gemini", capabilities: ["text", "image"], needsKey: true, defaultModel: { text: "gemini-2.5-flash", image: "gemini-2.5-flash-image" }, isFreeDefault: true, costHint: "Free tier with daily limits; paid beyond that if billing is enabled on the key.", signupUrl: "https://aistudio.google.com/apikey" },
  { provider: "cloudflare", name: "Cloudflare Workers AI", capabilities: ["image"], needsKey: true, extraFields: [{ key: "accountId", label: "Cloudflare account ID", required: true }], defaultModel: { image: "@cf/black-forest-labs/flux-1-schnell" }, isFreeDefault: true, costHint: "Free daily allowance (10,000 neurons/day), then paid.", signupUrl: "https://dash.cloudflare.com/profile/api-tokens" },
  { provider: "openai_compat", name: "OpenAI-compatible image API", capabilities: ["image"], needsKey: true, extraFields: [{ key: "baseUrl", label: "Base URL (e.g. https://api.openai.com/v1)", required: true }], defaultModel: { image: "gpt-image-1" }, isFreeDefault: false, costHint: "Usually paid per image." },
  { provider: "pollinations", name: "Pollinations (no key)", capabilities: ["image"], needsKey: false, isFreeDefault: true, costHint: "Free, no account. Quality and uptime vary." },
  { provider: "replicate", name: "Replicate (AI video)", capabilities: ["video"], needsKey: true, defaultModel: { video: "minimax/video-01" }, isFreeDefault: false, costHint: "Paid per video (often $0.25 to $1+).", signupUrl: "https://replicate.com/account/api-tokens" },
  { provider: "elevenlabs", name: "ElevenLabs voice", capabilities: ["voice"], needsKey: true, extraFields: [{ key: "voiceId", label: "Voice ID" }], isFreeDefault: true, costHint: "Free tier (about 10k characters/month), then paid.", signupUrl: "https://elevenlabs.io/app/settings/api-keys" },
  { provider: "google_tts", name: "Google Cloud Text-to-Speech", capabilities: ["voice"], needsKey: true, isFreeDefault: true, costHint: "Free monthly quota, then paid.", notes: "Supports hi-IN and en-IN voices." },
  { provider: "template", name: "Built-in templates", capabilities: ["text"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },
  { provider: "local_render", name: "Built-in brand illustrations", capabilities: ["image"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },
  { provider: "local_ffmpeg", name: "Built-in FFmpeg Reel engine", capabilities: ["video"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },
  { provider: "silent", name: "No voiceover", capabilities: ["voice"], needsKey: false, isFreeDefault: true, costHint: "Free." },
];

export const BUILTIN_PROVIDERS = new Set(["template", "local_render", "local_ffmpeg", "silent"]);
