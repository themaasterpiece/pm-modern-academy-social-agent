# PM Modern Academy — Social Media Agent

An AI marketing assistant for **PM Modern Academy** (CBSE, Ashok Nagar, Gaya, Bihar 823001). It plans a monthly
content calendar, writes captions in English, Hindi and Hinglish, designs branded creatives and Reels, and publishes
to the school's **Facebook Page** and **Instagram** account through Meta's official Graph API. It also tracks local
competitor schools, runs admission campaigns from admin-approved facts only, and learns from weekly analytics.

It runs on the school NAS with Docker Compose, next to the school ERP, without touching it.

> **Safety first.** Every post passes a safety policy, so it never makes unapproved fee, discount, admission,
> result or scholarship claims, never mentions competitors, and never uses student personal data or real photos
> without consent. In **Approval mode** (the default) nothing is published until a person approves it. The red
> **STOP ALL PUBLISHING** button holds everything instantly.

## What's in the box

| Area | What it does |
|---|---|
| Content calendar | Day, week and month views, drag to reschedule, festivals and school events. Configurable content mix (default 25/20/20/20/15) that adapts weekly |
| AI Content Studio | Captions and hashtags, branded templates (1080×1350, 1080×1080, 1080×1920), AI images, Reels with voiceover. Text on images is drawn by the design engine, never by the AI image model |
| Publishing | Facebook and Instagram image, carousel, Reel and Story posts. Database-backed scheduler (stored in UTC, shown in IST), retries with backoff, duplicate prevention, failed queue, alerts, and recovery after restarts |
| Modes and safety | Approval and Autonomous modes, a mandatory safety policy, STOP ALL, and an audit log |
| Competitor research | 15 Gaya CBSE schools from public sources (CBSE SARAS). Missing data is labelled, never guessed. Refreshed weekly, respects robots.txt |
| Analytics | Daily and monthly snapshots that are never deleted, a weekly self-review, and enquiry tracking |
| Admissions | Campaigns built only on dates, fees and seats the admin has approved |
| AI providers | Free tiers first, built-in offline fallbacks, per-provider limits and cost caps. Paid usage only when explicitly allowed |
| Admin | 15 sections, users and roles (Owner, Admin, Editor, Viewer), notifications (email now, WhatsApp-ready) |

## Documents

| For | Read |
|---|---|
| **Putting it on the NAS** | [docs/DEPLOY_NAS.md](docs/DEPLOY_NAS.md) |
| **Adding credentials and going live (last step)** | [docs/GO_LIVE.md](docs/GO_LIVE.md) |
| Connecting Facebook and Instagram | [docs/META_SETUP.md](docs/META_SETUP.md) |
| AI keys (free tiers, limits, costs) | [docs/AI_PROVIDERS.md](docs/AI_PROVIDERS.md) |
| Using the dashboard | [docs/ADMIN_MANUAL.md](docs/ADMIN_MANUAL.md) |
| Backups and recovery | [docs/BACKUP_RECOVERY.md](docs/BACKUP_RECOVERY.md) |
| Security checklist | [docs/SECURITY.md](docs/SECURITY.md) |
| When something goes wrong | [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) |
| Feature status | [docs/FEATURE_TRACKER.md](docs/FEATURE_TRACKER.md) |
| Test results | [docs/TEST_REPORT.md](docs/TEST_REPORT.md) |
| How it is built | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |

## Quick start (on the NAS)

```sh
git clone https://github.com/themaasterpiece/pm-modern-academy-social-agent.git pmma-social
cd pmma-social
cp .env.example .env        # fill in the [REQUIRED] lines (see docs/DEPLOY_NAS.md)
docker compose up -d --build
```

Open `http://<NAS-IP>:8090` (or the Cloudflare tunnel address) and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
It starts in **sandbox mode**: a built-in fake Facebook/Instagram, so you can try everything safely. Switching to
the real accounts is the last step ([docs/GO_LIVE.md](docs/GO_LIVE.md)).

## Development

Needs Node 22, pnpm 10, PostgreSQL 16, Redis 7 and ffmpeg.

```sh
pnpm install
cp .env.example apps/api/.env   # set DATABASE_URL, REDIS_URL, NODE_ENV=development, COOKIE_SECURE=false, APP_BASE_URL=http://localhost:5173
pnpm --filter api exec prisma migrate deploy && pnpm --filter api seed
pnpm dev:api & pnpm dev:worker & pnpm dev:web     # dashboard on http://localhost:5173
pnpm test                                          # 87 API tests (needs the pmma_test database)
E2E_BASE_URL=http://localhost:5173 pnpm e2e        # 15 browser tests (sandbox mode)
```

```
apps/api     Fastify API, worker (scheduler, generation, analytics), Prisma schema and migrations
apps/web     React dashboard
e2e          Playwright browser tests
deploy       nginx config, backup and restore scripts
docs         guides
```
