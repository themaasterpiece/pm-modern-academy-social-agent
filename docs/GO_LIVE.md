# Going live: where to put the credentials

Everything has been built and tested in **sandbox mode**. Going live means adding credentials in **one file**,
`.env` in the `pmma-social` folder on the NAS, and restarting. Nothing needs to be typed into the code.

You never give anyone your Facebook password. Facebook and Instagram are connected by clicking **Connect with
Facebook** and signing in on Meta's own page.

## Checklist

| # | What | Where | Needed? |
|---|---|---|---|
| 1 | Meta App ID and App Secret | `.env`: `META_APP_ID`, `META_APP_SECRET` (+ `META_CONFIG_ID` for Business apps) | **Yes**, to publish |
| 2 | Switch to the real Meta API | `.env`: `META_MODE=live` | **Yes** |
| 3 | Email for alerts | `.env`: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Recommended |
| 4 | Free AI services: real stock photos/footage, AI photos, Indian voiceovers, captions | `.env`: `PEXELS_API_KEY`, `PIXABAY_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`, `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`, `GEMINI_API_KEY`. Or **Settings → AI providers → Add provider**. Step by step: [CREDENTIALS_PLAN.md](CREDENTIALS_PLAN.md) | Recommended (all free) |
| 5 | Paid Claude key (best quality) | `.env`: `ANTHROPIC_API_KEY`, `AI_ALLOW_PAID=true`, `AI_MONTHLY_BUDGET_USD=10` | Optional |
| 6 | School facts (fees, dates, results, achievements) | Dashboard: **Brand Kit → School profile / Approved facts**, **Admissions Campaigns** | Recommended |
| 7 | Real school photos (with consent) | Dashboard: **Media Library → Upload** | Recommended |

AI keys in `.env` are copied into the encrypted database **the first time** the app starts with them, and are never
shown again in full. After that, add, replace or remove keys in **Settings → AI providers** (changing the `.env`
line later has no effect on a provider that already exists). Meta and SMTP settings are always read from `.env`.

## Step by step

1. **Create the Meta app** (about 20 minutes): follow [META_SETUP.md](META_SETUP.md). You get an App ID and App Secret.
2. Edit `.env` on the NAS:
   ```ini
   META_MODE=live
   META_APP_ID=123456789012345
   META_APP_SECRET=abcdef0123456789abcdef0123456789
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=office@example.com
   SMTP_PASS=<a Gmail App Password, not the Google password>
   SMTP_FROM="PM Modern Academy Social <office@example.com>"
   GEMINI_API_KEY=<optional>
   ```
3. Apply: `docker compose up -d` (it recreates the api and worker with the new settings).
4. Sign in → **Settings → System health**: "Meta API: live mode" should be green.
5. **Facebook Integration → Connect with Facebook** → sign in on Meta's page → choose the **PM Modern Academy Page**
   and its linked **Instagram** account → allow all permissions. Both integration pages should then say **Connected**.
6. Check that **Settings → Mode & strategy** is on **Approval mode**.
7. **Do one authorised test post**: create a post in the Studio, approve it, then use **Publish now**. Check it on Facebook
   and Instagram, and delete it there if you don't want to keep it.
8. **Notifications → Delivery channels**: an email channel for `ADMIN_EMAIL` is created automatically. Press **Test**
   to check that mail arrives, and add other people (for example, the principal) if you like.

Moving from sandbox to live doesn't publish anything by itself. Posts already in the calendar still need approval in
Approval mode.

## Turning it off again

- Pause everything: the red **STOP ALL PUBLISHING** button (top right).
- Back to the fake Meta: set `META_MODE=sandbox` and run `docker compose up -d`.
- Disconnect Facebook: **Facebook Integration → Disconnect**. You can also remove the app at facebook.com → Settings →
  Business integrations.
