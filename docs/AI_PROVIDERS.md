# AI providers: setup, limits and costs

The agent works **with no AI keys at all**: captions come from built-in, safety-checked templates; images from
built-in brand illustrations; Reels from the built-in video maker (ffmpeg); voiceovers are optional. AI keys make
captions more varied and add AI images. **Free tiers are always tried first. Paid usage never happens unless you
explicitly allow it, and it stops at your monthly cap.**

## How the router decides

For each job (text, image, video, voice) it tries the providers for that capability from **lowest priority number
first**, skipping any that:

- is switched off,
- is paid while **Allow paid usage** is off,
- has reached its daily or monthly request limit, or its monthly cost limit.

If a provider fails, it moves to the next one. The built-in providers (priority 99) are the last fallback, so posts
are always produced. Every call is logged with its cost. If a provider keeps failing, or you're near a limit, you get
a notification. See **Settings → AI providers & costs**.

## Providers

| Provider | Used for | Cost | Get a key |
|---|---|---|---|
| Built-in templates, illustrations, Reel maker | text, images, video | free, offline | nothing to set up |
| **Google Gemini** (recommended first) | captions, strategy, images | free tier with daily limits; paid only if billing is enabled on the Google project | <https://aistudio.google.com/apikey> |
| **Cloudflare Workers AI** | AI images (FLUX schnell) | free daily allowance (10,000 neurons/day), then paid | Account ID from the Cloudflare dashboard; API token with "Workers AI" permission at <https://dash.cloudflare.com/profile/api-tokens> |
| **ElevenLabs** | voiceovers for Reels | free tier (about 10k characters/month) | <https://elevenlabs.io/app/settings/api-keys> |
| **Claude (Anthropic)** | best captions, strategy, competitor research | paid: about $4 per million input tokens and $20 per million output tokens (Claude Opus 5.5). A caption costs well under $0.01 | <https://console.anthropic.com/> |
| **Replicate** | AI video clips | paid per video ($0.25–$1+) | <https://replicate.com/account/api-tokens> |

Prices change. The figures above were checked in December 2026. Set your own per-unit costs in the provider's
settings so the cost tracking matches your bill.

## Adding a key

**From the dashboard (recommended):** Settings → AI providers & costs → **Add provider** → choose the provider,
paste the key, set the priority and limits → **Save** → **Test**. The key is encrypted (AES-256-GCM) and is never
shown again, only its last 4 characters.

**From `.env` (first start only):** `GEMINI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`,
`ANTHROPIC_API_KEY` (with `AI_ALLOW_PAID` and `AI_MONTHLY_BUDGET_USD`). These are imported once. After that, manage
the keys in the dashboard.

## Recommended setup

1. Gemini key, priority 1, daily limit 200 → better captions for free.
2. Cloudflare Workers AI, priority 1, daily limit 60 → free AI images. These are always labelled "AI illustration",
   never presented as real school photos, and never show identifiable children.
3. Optional: Claude, priority 0, **Allow paid usage** on, monthly cost limit $10 → best quality, with Gemini and the
   templates as fallbacks once the cap is reached.

## Limits and safety

- Paid providers start with **Allow paid usage off** and a $10 monthly cap. Changing either is recorded in the audit log.
- All AI text still goes through the safety policy before it can be approved or published.
- Keys live only on the server. The dashboard never receives them.
