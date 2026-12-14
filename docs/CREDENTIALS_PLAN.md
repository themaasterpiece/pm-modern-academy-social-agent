# Free AI services: how to get each key, and where to put it

This plan adds five **free** services that make the posts look professional instead of template-like. You can do
them in any order and skip any of them, because the agent keeps working without them. Plan for about 45 minutes in
total. None of them needs a credit card, except Azure, which asks for one to verify who you are. The free Azure
tier never charges.

| # | Service | What it improves | Free allowance | Time |
|---|---|---|---|---|
| 1 | **Pexels** | Real, professional photos **and video clips** behind posts and Reels | 200 requests/hour, 20,000/month | 5 min |
| 2 | **Pixabay** | A second library of real photos and clips (backup for Pexels) | 100 requests/minute | 5 min |
| 3 | **Cloudflare Workers AI** | Art-directed AI photos (FLUX.2) for scenes stock libraries don't have | 10,000 "neurons"/day: about 5 top-quality and 80 fast images | 10 min |
| 4 | **Azure Speech** | Natural Indian voiceovers for Reels (English *Neerja*, Hindi *Swara*) | 500,000 characters/month (about 3,000 Reels) | 15 min |
| 5 | **Google Gemini** | More varied, sharper captions and strategy | Free daily quota | 5 min |

**Recommended order: 2 → 4 → 3 → 5, then 1 if possible.** Pixabay gives the biggest jump in quality straight away.

> **Note (14 Dec 2026):** Pexels has paused new API keys ("New API key issuance is currently paused"). Use
> **Pixabay** instead. It provides the same thing: real photos and portrait video clips for Reels. Add Pexels later
> as a second source if Pexels reopens sign-ups.

---

## Where to put a key: two ways

**A. In the dashboard (easiest, works any time).**
Sign in, then go to **Settings → AI providers & costs → Add provider**. Choose the **Capability** and the
**Provider**, paste the key (plus any extra field it asks for), and press **Add**. Then press **Test** on the new
row: it should turn green with a short message. The key is encrypted and never shown again, only its last 4
characters.

| Service | Capability | Provider | Extra fields |
|---|---|---|---|
| Pexels | stock | Pexels (stock photos and videos) | — |
| Pixabay | stock | Pixabay (stock photos and videos) | — |
| Cloudflare | image | Cloudflare Workers AI | Account ID. Optional Model: `@cf/black-forest-labs/flux-2-klein-9b` (best) or `@cf/black-forest-labs/flux-1-schnell` (fast) |
| Azure Speech | voice | Microsoft Azure AI Speech | Region (for example `centralindia`) |
| Gemini | text | Google Gemini | — |

**B. In `.env` on the NAS (before or at first start).**
Open `.env` in the `pmma-social` folder and fill in the lines below, then run `docker compose up -d`:

```ini
PEXELS_API_KEY=
PIXABAY_API_KEY=
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
AZURE_SPEECH_KEY=
AZURE_SPEECH_REGION=centralindia
GEMINI_API_KEY=
```

Each key is copied into the encrypted database **once**, with sensible free limits. A Cloudflare key creates two
rows: FLUX.2 klein (5 a day) first, then FLUX.1 schnell (80 a day). Changing a `.env` line later does **not** update
a provider that already exists. To replace a key, use **Settings → AI providers → Edit → Replace API key**.

---

## 1. Pexels (real photos and video)

1. Go to <https://www.pexels.com/join/> and create a free account. Use the school's email address.
2. Open <https://www.pexels.com/api/new/>.
3. Fill in the short form:
   - **Project name:** PM Modern Academy social media
   - **URL:** the school website or Facebook Page
   - **Description:** "Background photos and short clips for the school's own Facebook and Instagram posts."
4. Accept the terms. Your **API key** is shown on the next page. Copy it.
5. Enter it: `PEXELS_API_KEY=` or **Add provider → stock → Pexels**.

The Pexels licence allows free commercial use. The agent still stores the photographer's name and the source link
on every picture (Media Library → item → licence).

## 2. Pixabay (backup library)

1. Create a free account at <https://pixabay.com/accounts/register/> and confirm the email.
2. While logged in, open <https://pixabay.com/api/docs/>. Under **Parameters**, the row `key (required)` shows
   **your API key** in green. Copy it.
3. Enter it: `PIXABAY_API_KEY=` or **Add provider → stock → Pixabay**.

## 3. Cloudflare Workers AI (AI photos)

1. Sign up at <https://dash.cloudflare.com/sign-up>. The free plan is enough, and you don't need to add a website.
2. **Account ID:** on the dashboard home page, click the **⋯** menu next to your account name and choose **Copy
   account ID**. You can also find it under **Workers & Pages** in the right-hand column.
3. **API token:** go to **My Profile → API Tokens** (<https://dash.cloudflare.com/profile/api-tokens>) → **Create
   Token**. Use the **Workers AI** template, then **Continue to summary → Create Token**. Copy the token now, because
   Cloudflare shows it only once.
4. Enter both: `CLOUDFLARE_ACCOUNT_ID=` and `CLOUDFLARE_API_TOKEN=`, or **Add provider → image → Cloudflare**, with
   the token as the key and the Account ID in its own field.

On the free plan Cloudflare **stops** at the daily allowance instead of charging. The allowance resets at 5:30 AM
IST. The agent then falls back to stock photos or the built-in illustrations. AI images are always labelled
**"AI-generated image"** on the post, and the prompts never ask for portraits of children.

## 4. Azure Speech (voiceover)

1. Create a free Azure account at <https://azure.microsoft.com/free/>. It asks for a phone number and a card **for
   identity checks only**. The Free (F0) Speech tier below never charges.
2. Go to <https://portal.azure.com> → **Create a resource**, search for **Speech**, choose **Speech** (Azure AI
   services), then **Create**.
3. Fill in the form:
   - **Resource group:** create a new one called `pmma-social`
   - **Region:** **Central India**
   - **Name:** `pmma-voice` (any unique name works)
   - **Pricing tier:** **Free F0**

   Then click **Review + create → Create**.
4. When it finishes, click **Go to resource → Keys and Endpoint**. Copy **KEY 1** and note the **Location/Region**
   (`centralindia`).
5. Enter them: `AZURE_SPEECH_KEY=` and `AZURE_SPEECH_REGION=centralindia`, or **Add provider → voice → Microsoft
   Azure AI Speech**, with KEY 1 as the key and `centralindia` as the Region.

Voices used: English `en-IN-NeerjaNeural`, Hindi and Hinglish `hi-IN-SwaraNeural`. You can change them in the
provider's extra fields (`voice_en`, `voice_hi`).

## 5. Google Gemini (captions)

1. Go to <https://aistudio.google.com/apikey> and sign in with the school's Google account.
2. **Create API key → Create API key in new project.** Do **not** enable billing on that project. Without billing,
   it can only ever use the free quota.
3. Enter it: `GEMINI_API_KEY=` or **Add provider → text → Google Gemini**.

Note: Google may use free-tier prompts to improve its products. The agent never sends student names or personal data.

---

## Check that it all works (no posting)

1. **Settings → AI providers & costs:** press **Test** on each new row. Every row should report success. For
   example, Pexels reports "Found a photo by …" and Azure reports "Voice … KB of audio".
2. Make sure **Settings → Mode & strategy** is on **Approval mode**.
3. **Content Calendar → New post:** create one *Image* post and one *Reel*. The agent generates them straight
   away. They wait in the Approval Queue and are **not** published.
4. Open each post's preview:
   - **IMAGE:** the background is a real photo or an AI photo. A small **"Representative image"** or
     **"AI-generated image"** tag appears top right.
   - **REEL:** the background is moving footage, with your headline, brand colours, CTA and an Indian voiceover.
5. **Media Library:** the stock items show the licence, the photographer and the source link.
6. **Settings → Mode & strategy → "Pictures when no school photo matches"** chooses between **real stock first**
   (the default, most natural) and **AI images first**.

## What the agent does with these services

- **Your own photos always come first.** Approved, consented school photos in the Media Library are used before
  anything else.
- **Professional, not generic.** Every AI image goes through an *art director* step. It sets an editorial
  documentary style, a varied camera shot and natural light, and places the scene in a real Gaya school. It adds
  small touches of the school colours and keeps calm space where the headline goes. It also bans the usual AI
  clichés: glowing icons, plastic skin, extra fingers, and text inside the picture.
- **Honest labelling.** Stock and AI pictures are tagged on the creative and in the Media Library. They are never
  described as PM Modern Academy students, staff or events. No picture is used twice within 6 months.
- **Never paid by surprise.** All five services are set up as free, with daily limits. If a limit is reached, the
  agent moves to the next free source and finally to the built-in designs. Posting never stops because of this.
