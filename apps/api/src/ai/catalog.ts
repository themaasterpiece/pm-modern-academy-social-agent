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
  /** OpenAI-compatible providers: the API address used when the admin leaves it empty. */
  baseUrl?: string;
  /** Suggested models per capability (shown in the model list). */
  models?: Partial<Record<"text" | "image" | "video" | "voice", string[]>>;
  /** Lists its models with GET {baseUrl}/models (OpenAI-compatible). */
  listsModels?: boolean;
  /** "Other provider": the admin types the name, address, model and key. */
  custom?: boolean;
}

const OPENAI_TEXT = (provider: string, name: string, baseUrl: string, costHint: string, signupUrl: string, notes?: string, extra: Partial<CatalogEntry> = {}): CatalogEntry =>
  ({ provider, name, capabilities: ["text"], needsKey: true, isFreeDefault: false, costHint, signupUrl, baseUrl, listsModels: true, notes, ...extra });

/**
 * Providers offered in "Add provider", about ten per kind, ordered roughly best-first. Free/paid is only the default:
 * the admin decides. A paid provider is never used until "Allow paid usage" is ticked, and always has a monthly $ cap.
 */
export const PROVIDER_CATALOG: CatalogEntry[] = [
  // ── Text (captions, strategy, research, picture analysis) ──
  { provider: "anthropic", name: "Claude (Anthropic)", capabilities: ["text"], needsKey: true, defaultModel: { text: "claude-opus-5-5" }, models: { text: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"] }, isFreeDefault: false, costHint: "Paid: about $4 per million input tokens and $20 per million output tokens (Claude Opus 5.5). A typical caption costs well under $0.01.", signupUrl: "https://console.anthropic.com/", notes: "Best quality captions, strategy and competitor research (web search). Can look at pictures." },
  { provider: "gemini", name: "Google Gemini", capabilities: ["text", "image"], needsKey: true, defaultModel: { text: "gemini-3.5-flash-lite", image: "gemini-2.5-flash-image" }, isFreeDefault: true, costHint: "Captions: free tier with daily limits. Images: free only while Google offers a free image quota on keys without billing (about $0.04 per image with billing). Use a Google project WITHOUT billing so it can never charge.", signupUrl: "https://aistudio.google.com/apikey", notes: "Can search Google and look at pictures (used for competitor post analysis)." },
  OPENAI_TEXT("openai", "OpenAI (ChatGPT models)", "https://api.openai.com/v1", "Paid per token. Small models cost fractions of a cent per caption.", "https://platform.openai.com/api-keys", "Can look at pictures."),
  OPENAI_TEXT("groq", "Groq (very fast open models)", "https://api.groq.com/openai/v1", "Free tier with rate limits; paid plans per token.", "https://console.groq.com/keys", undefined, { isFreeDefault: true }),
  OPENAI_TEXT("mistral", "Mistral AI", "https://api.mistral.ai/v1", "Free experiment tier with limits; paid per token.", "https://console.mistral.ai/api-keys"),
  OPENAI_TEXT("deepseek", "DeepSeek", "https://api.deepseek.com", "Paid per token, very low prices.", "https://platform.deepseek.com/api_keys"),
  OPENAI_TEXT("xai", "xAI Grok", "https://api.x.ai/v1", "Paid per token.", "https://console.x.ai/"),
  OPENAI_TEXT("openrouter", "OpenRouter (hundreds of models, one key)", "https://openrouter.ai/api/v1", "Paid per token; some models are free (marked :free).", "https://openrouter.ai/keys", "One key for models from many companies."),
  OPENAI_TEXT("together", "Together AI (open models)", "https://api.together.xyz/v1", "Paid per token.", "https://api.together.ai/settings/api-keys"),
  OPENAI_TEXT("perplexity", "Perplexity (answers with web search)", "https://api.perplexity.ai", "Paid per request and token.", "https://www.perplexity.ai/settings/api", "Searches the web, useful for competitor research.", { listsModels: false, models: { text: ["sonar", "sonar-pro"] }, defaultModel: { text: "sonar" } }),
  OPENAI_TEXT("cerebras", "Cerebras (very fast open models)", "https://api.cerebras.ai/v1", "Free tier with daily limits; paid plans.", "https://cloud.cerebras.ai/", undefined, { isFreeDefault: true }),
  { provider: "template", name: "Built-in templates", capabilities: ["text"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },

  // ── Images ──
  { provider: "cloudflare", name: "Cloudflare Workers AI", capabilities: ["image"], needsKey: true, extraFields: [{ key: "accountId", label: "Cloudflare account ID", required: true }], defaultModel: { image: "@cf/black-forest-labs/flux-2-klein-9b" }, models: { image: ["@cf/black-forest-labs/flux-2-klein-9b", "@cf/black-forest-labs/flux-1-schnell", "@cf/leonardo/lucid-origin"] }, isFreeDefault: true, costHint: "Free daily allowance of 10,000 neurons: about 6 FLUX.2 klein images or 100+ FLUX.1 schnell images a day. Set a daily limit so it never goes over.", signupUrl: "https://dash.cloudflare.com/profile/api-tokens", notes: "Models: @cf/black-forest-labs/flux-2-klein-9b (best free quality), @cf/black-forest-labs/flux-1-schnell (fast, many per day), @cf/leonardo/lucid-origin (photographic, about 2 a day)." },
  { provider: "openai_compat", name: "OpenAI images (gpt-image)", capabilities: ["image"], needsKey: true, extraFields: [{ key: "baseUrl", label: "API address (leave empty for OpenAI)" }], defaultModel: { image: "gpt-image-1" }, isFreeDefault: false, costHint: "Paid per image (a few cents).", signupUrl: "https://platform.openai.com/api-keys" },
  { provider: "replicate", name: "Replicate (FLUX, Ideogram, Recraft, Imagen, Seedream …)", capabilities: ["image", "video"], needsKey: true, defaultModel: { image: "black-forest-labs/flux-schnell", video: "minimax/video-01" }, models: { image: ["black-forest-labs/flux-schnell", "black-forest-labs/flux-1.1-pro", "ideogram-ai/ideogram-v3-turbo", "recraft-ai/recraft-v3", "google/imagen-4", "bytedance/seedream-3"], video: ["kwaivgi/kling-v2.1", "google/veo-3-fast", "minimax/hailuo-02", "bytedance/seedance-1-lite", "wan-video/wan-2.2-t2v-fast", "luma/ray-flash-2-540p", "minimax/video-01"] }, isFreeDefault: false, costHint: "Paid per image (about $0.003 to $0.08) or per video (often $0.25 to $1+).", signupUrl: "https://replicate.com/account/api-tokens", notes: "One key for many top image and video models. Type any model name from replicate.com (owner/model)." },
  { provider: "fal_image", name: "fal.ai images (FLUX, Imagen, Ideogram, Recraft …)", capabilities: ["image"], needsKey: true, defaultModel: { image: "fal-ai/flux/dev" }, models: { image: ["fal-ai/flux/dev", "fal-ai/flux/schnell", "fal-ai/flux-pro/v1.1", "fal-ai/imagen4/preview", "fal-ai/ideogram/v3", "fal-ai/recraft-v3"] }, isFreeDefault: false, costHint: "Paid per image: FLUX dev about $0.025, FLUX schnell about $0.003.", signupUrl: "https://fal.ai/dashboard/keys", notes: "Also used by Pro Studio (key FAL_KEY). Type any model id from fal.ai/models." },
  { provider: "fal_video", name: "fal.ai video (Kling, Wan, Veo, OmniHuman …)", capabilities: ["video"], needsKey: true, defaultModel: { video: "fal-ai/kling-video/v2.1/standard/text-to-video" }, models: { video: ["fal-ai/kling-video/v2.1/standard/text-to-video", "fal-ai/wan/v2.2-a14b/image-to-video", "fal-ai/veo3/fast", "fal-ai/minimax/hailuo-02/standard/text-to-video", "fal-ai/bytedance/omnihuman"] }, isFreeDefault: false, costHint: "Paid per second of video (often $0.05 to $0.30 a second).", signupUrl: "https://fal.ai/dashboard/keys", notes: "Also used by Pro Studio for Reels." },
  { provider: "stability", name: "Stability AI (Stable Image)", capabilities: ["image"], needsKey: true, defaultModel: { image: "core" }, models: { image: ["core", "ultra"] }, isFreeDefault: false, costHint: "Paid with credits (Core about $0.03 an image).", signupUrl: "https://platform.stability.ai/account/keys" },
  { provider: "together_image", name: "Together AI images (FLUX)", capabilities: ["image"], needsKey: true, baseUrl: "https://api.together.xyz/v1", defaultModel: { image: "black-forest-labs/FLUX.1-schnell" }, models: { image: ["black-forest-labs/FLUX.1-schnell", "black-forest-labs/FLUX.1.1-pro"] }, isFreeDefault: false, costHint: "Paid per image (FLUX schnell is very cheap).", signupUrl: "https://api.together.ai/settings/api-keys" },
  { provider: "pollinations", name: "Pollinations (no key)", capabilities: ["image"], needsKey: false, isFreeDefault: true, costHint: "Free, no account. Quality and uptime vary." },
  { provider: "local_render", name: "Built-in brand illustrations", capabilities: ["image"], needsKey: false, isFreeDefault: true, costHint: "Free, offline." },

  // ── Video (Reels) ──
  { provider: "local_ffmpeg", name: "Built-in FFmpeg Reel engine", capabilities: ["video"], needsKey: false, isFreeDefault: true, costHint: "Free, offline. Builds Reels from photos, clips and voiceover." },

  // ── Voice ──
  { provider: "azure_tts", name: "Microsoft Azure AI Speech", capabilities: ["voice"], needsKey: true, extraFields: [{ key: "region", label: "Region (e.g. centralindia)", required: true }, { key: "voice_en", label: "English voice (default en-IN-NeerjaNeural)" }, { key: "voice_hi", label: "Hindi voice (default hi-IN-SwaraNeural)" }], isFreeDefault: true, costHint: "Free F0 tier: 0.5 million characters a month (hundreds of Reel voiceovers). Commercial use allowed.", signupUrl: "https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices", notes: "Natural Indian English and Hindi neural voices. Recommended for voiceovers." },
  { provider: "sarvam", name: "Sarvam AI Bulbul (Indian voices)", capabilities: ["voice"], needsKey: true, extraFields: [{ key: "speaker", label: "Speaker (v4: e.g. ritu_hi_reels, ritu_en_reels; v3: e.g. ishita, shubh)" }, { key: "pace", label: "Pace (0.5–2, default 1)" }], defaultModel: { voice: "bulbul:v4-flash" }, models: { voice: ["bulbul:v4-flash", "bulbul:v3"] }, isFreeDefault: false, costHint: "₹100 free credit at signup, then pay as you go: Bulbul v4 Flash ₹20 per 10,000 characters (about ₹1 per Reel voiceover), v3 ₹30. Tick “Allow paid usage”.", signupUrl: "https://dashboard.sarvam.ai/", notes: "Made in India: the most natural Hindi, Hinglish and Indian-English voices. Pro Studio uses it first for voiceovers when set up." },
  { provider: "elevenlabs", name: "ElevenLabs voice", capabilities: ["voice"], needsKey: true, extraFields: [{ key: "voiceId", label: "Voice ID" }], isFreeDefault: false, costHint: "Paid plan needed: the free plan does not allow commercial use and requires attribution in every post.", signupUrl: "https://elevenlabs.io/app/settings/api-keys" },
  { provider: "openai_tts", name: "OpenAI text-to-speech", capabilities: ["voice"], needsKey: true, baseUrl: "https://api.openai.com/v1", extraFields: [{ key: "voice", label: "Voice (e.g. alloy, nova, shimmer)" }], defaultModel: { voice: "gpt-4o-mini-tts" }, models: { voice: ["gpt-4o-mini-tts", "tts-1", "tts-1-hd"] }, isFreeDefault: false, costHint: "Paid per character (about $0.015 per 1,000 characters).", signupUrl: "https://platform.openai.com/api-keys" },
  { provider: "google_tts", name: "Google Cloud Text-to-Speech", capabilities: ["voice"], needsKey: true, isFreeDefault: false, costHint: "Free monthly quota, but the Google project needs billing enabled, so it is treated as paid.", notes: "Supports hi-IN and en-IN voices." },
  { provider: "silent", name: "No voiceover", capabilities: ["voice"], needsKey: false, isFreeDefault: true, costHint: "Free." },

  // ── Stock photos and clips (only sources whose API allows free commercial use of downloaded files) ──
  { provider: "pexels", name: "Pexels (stock photos and videos)", capabilities: ["stock"], needsKey: true, isFreeDefault: true, costHint: "Free: 200 requests an hour, 20,000 a month. Free for commercial use.", signupUrl: "https://www.pexels.com/api/new/", notes: "Real photos and portrait video clips. Reels are built from these clips. Always labelled as representative, never as PM Modern Academy." },
  { provider: "pixabay", name: "Pixabay (stock photos and videos)", capabilities: ["stock"], needsKey: true, isFreeDefault: true, costHint: "Free: 100 requests a minute. Free for commercial use.", signupUrl: "https://pixabay.com/api/docs/", notes: "Second source of photos and clips." },

  // ── Other provider: any OpenAI-compatible service the admin has details for ──
  { provider: "custom_text", name: "➕ Other provider (enter its details)", capabilities: ["text"], needsKey: true, custom: true, listsModels: true, extraFields: [{ key: "baseUrl", label: "API address (base URL, e.g. https://api.example.com/v1)", required: true }], isFreeDefault: false, costHint: "Works with any OpenAI-compatible chat API. Mark it free or paid yourself." },
  { provider: "custom_image", name: "➕ Other provider (enter its details)", capabilities: ["image"], needsKey: true, custom: true, extraFields: [{ key: "baseUrl", label: "API address (base URL, e.g. https://api.example.com/v1)", required: true }], isFreeDefault: false, costHint: "Works with any OpenAI-compatible /images/generations API." },
  { provider: "custom_voice", name: "➕ Other provider (enter its details)", capabilities: ["voice"], needsKey: true, custom: true, extraFields: [{ key: "baseUrl", label: "API address (base URL, e.g. https://api.example.com/v1)", required: true }, { key: "voice", label: "Voice name" }], isFreeDefault: false, costHint: "Works with any OpenAI-compatible /audio/speech API." },
  { provider: "custom_video", name: "➕ Other video model (Replicate or fal.ai model)", capabilities: ["video"], needsKey: true, custom: true, extraFields: [{ key: "host", label: "Where it runs: replicate or fal", required: true }], isFreeDefault: false, costHint: "Any video model on Replicate (owner/model) or fal.ai (fal-ai/…). Paid per video." },
];

export const BUILTIN_PROVIDERS = new Set(["template", "local_render", "local_ffmpeg", "silent"]);
