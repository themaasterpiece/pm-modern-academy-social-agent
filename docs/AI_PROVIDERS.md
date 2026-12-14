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
| **Pexels** | real stock photos and portrait video clips (Reels are built from these) | free: 200 requests/hour, 20,000/month | <https://www.pexels.com/api/new/> |
| **Pixabay** | second stock library | free: 100 requests/minute | key shown at <https://pixabay.com/api/docs/> when logged in |
| **Cloudflare Workers AI** | AI photos: FLUX.2 klein (best) and FLUX.1 schnell (fast) | free 10,000 neurons/day (about 5 klein + 80 schnell); the free plan stops instead of charging | Account ID from the Cloudflare dashboard; API token from the "Workers AI" template at <https://dash.cloudflare.com/profile/api-tokens> |
| **Azure AI Speech** | Indian English/Hindi voiceovers (en-IN-NeerjaNeural, hi-IN-SwaraNeural) | free F0: 500,000 characters/month | Speech resource, Free F0, region Central India, at <https://portal.azure.com> |
| **ElevenLabs** | voiceovers | treated as **paid**: the free plan does not allow commercial use | <https://elevenlabs.io/app/settings/api-keys> |
| **Claude (Anthropic)** | best captions, strategy, competitor research | paid: about $4 per million input tokens and $20 per million output tokens (Claude Opus 5.5). A caption costs well under $0.01 | <https://console.anthropic.com/> |
| **Replicate** | AI video clips | paid per video ($0.25–$1+) | <https://replicate.com/account/api-tokens> |

Prices change. The figures above were checked in December 2026. Set your own per-unit costs in the provider's
settings so the cost tracking matches your bill.

## Adding a key

**From the dashboard (recommended):** Settings → AI providers & costs → **Add provider** → choose the provider,
paste the key, set the priority and limits → **Save** → **Test**. The key is encrypted (AES-256-GCM) and is never
shown again, only its last 4 characters.

**From `.env` (first start only):** `PEXELS_API_KEY`, `PIXABAY_API_KEY`, `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`,
`GEMINI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`,
`ANTHROPIC_API_KEY` (with `AI_ALLOW_PAID` and `AI_MONTHLY_BUDGET_USD`). These are imported once. After that, manage
the keys in the dashboard.

## Recommended setup

Step-by-step sign-up instructions for every free service are in [CREDENTIALS_PLAN.md](CREDENTIALS_PLAN.md).

1. **Pexels** (+ Pixabay as backup) → real photos behind posts and real footage in Reels. Labelled "Representative
   image", with the photographer and licence stored in the Media Library.
2. **Azure Speech** → natural Indian voiceovers. The scene timing follows the narration.
3. **Cloudflare Workers AI** → art-directed AI photos for scenes the stock libraries don't have. Labelled
   "AI-generated image". Prompts never ask for portraits of children.
4. **Gemini** → more varied captions for free.
5. Optional: Claude, priority 0, **Allow paid usage** on, monthly cost limit $10 → best captions, with Gemini and the
   templates as fallbacks once the cap is reached.

**Picture order** (Settings → Mode & strategy → "Pictures when no school photo matches"):

1. approved school photos;
2. stock and AI pictures, in the order you choose (stock first by default);
3. the built-in brand illustration.

Every AI prompt goes through the art-direction step (`creative/artDirection.ts`). It sets an editorial documentary
style, rotates the camera shots, uses natural light and a Gaya/Bihar setting, adds touches of the brand colours and
keeps negative space for the headline. It also avoids the usual AI clichés.

## Limits and safety

- Paid providers start with **Allow paid usage off** and a $10 monthly cap. Changing either is recorded in the audit log.
- All AI text still goes through the safety policy before it can be approved or published.
- Keys live only on the server. The dashboard never receives them.
