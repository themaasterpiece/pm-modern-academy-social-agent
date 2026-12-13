# Architecture — PM Modern Academy Social Media Agent

## 1. Environment inspected (Phase 1, 13 Dec 2026)

| Item | Found | Notes |
|---|---|---|
| OS | Linux x86_64, 4 vCPU, 15 GB RAM, no GPU | Build/test sandbox. Production target: Ravi's NAS (Docker). |
| Node.js | 22.x, pnpm 10 | Docker runtime: Ubuntu 24.04 with the Node 22 binary from `node:22-bookworm-slim` (same base for build and runtime, so Prisma engines match OpenSSL). |
| PostgreSQL | 16 | Same major version used in Compose (`postgres:16-alpine`). |
| Redis | 7 | Compose uses `redis:7-alpine` with AOF persistence. |
| Docker / Compose | 29 / v5 | Full stack tested with `docker compose up`. |
| FFmpeg | 6.1 | Used for Reels/video rendering. Installed in the worker image. |
| Chrome | present | Playwright browser tests. |
| GitHub | not linked | Code is snapshotted into project files until a repo is added. |

## 2. High-level design

```
                ┌────────────────────────────── Docker Compose (NAS) ─────────────────────────────┐
 Browser ──▶ web (nginx: React SPA + /api proxy + /media) ──▶ api (Fastify, REST, OAuth callbacks)  │
                │                                              │        │                          │
                │                                              ▼        ▼                          │
                │                                         PostgreSQL   Redis ◀── worker (BullMQ)    │
                │                                         (truth)    (queues)   ├ dispatcher tick   │
                │                                              ▲                ├ publisher         │
                │                                              └────────────────┤ generator        │
                │                                                               ├ planner          │
                │       storage volume (/data/media) ◀──── sharp / FFmpeg ──────┤ analytics        │
                │                                                               ├ competitor intel │
                │                                                               └ notifications    │
                │  backup (pg_dump + media tar, nightly, rotated)                                   │
                └───────────────────────────────────────────────────────────────────────────────────┘
       Public media URL (Cloudflare tunnel) ──▶ /media/p/<token>.<ext>   (Instagram fetches images/videos from here)
```

* **api** – Fastify 5 + TypeScript. Auth, RBAC, REST endpoints for every dashboard screen, Meta OAuth start/callback, media upload, tracked redirect links (`/r/:code`) and enquiry webhook.
* **worker** – the same codebase started with `worker.ts`. Runs every background job. It needs no browser, no admin session and no Claude Code: it starts with the container (`restart: unless-stopped`).
* **web** – React 19 + Vite + Tailwind 4 SPA served by nginx, which also proxies `/api`, `/media/`, `/r/` and `/__sandbox` to the api container (the dashboard page itself is `/media-library`).
* **PostgreSQL** is the source of truth for every job. **Redis/BullMQ** is the execution transport. If Redis is wiped, the dispatcher rebuilds the queue from the database.

## 3. Scheduling and publishing engine

1. Every post that should go out creates one `PublishingJob` per platform with `scheduledAt` (UTC) and a unique `idempotencyKey = <postId>:<platform>:<format>`. A unique constraint blocks duplicates.
2. A **dispatcher** repeatable job runs every 30 seconds. It selects due jobs (`status IN (SCHEDULED, RETRY_WAIT) AND runAt <= now()`), moves them to `QUEUED` with a conditional update, and enqueues them into BullMQ with `jobId = publishingJob.id` (BullMQ dedupes by id).
3. The **publisher** claims the job (`QUEUED → RUNNING` with a lease timestamp), then:
   * checks the global **STOP ALL PUBLISHING** flag and the account's connection health;
   * re-checks that the post is still approved and passes the safety policy;
   * if a previous attempt already got an external id, verifies it on Meta instead of publishing again (prevents duplicates after crashes);
   * publishes through the Meta adapter and records a `PublishingAttempt` (request summary, response, error class, duration).
4. Errors are classified: **transient** (network, 5xx, rate limit, IG container still processing) → `RETRY_WAIT` with exponential backoff (1, 2, 4, 8, 16 min… capped, max attempts configurable); **permanent** (permission, invalid media, policy) → `FAILED` + admin alert. Exhausted retries also go to `FAILED`.
5. **Restart recovery**: on boot and every minute, jobs stuck in `RUNNING` with an expired lease go back to `RETRY_WAIT`; jobs that are overdue by more than the configurable grace window (default 3 h) become `MISSED` and the admin is alerted rather than posting a "Good morning" message at night.
6. All timestamps are stored in UTC (`timestamptz`) and rendered in `Asia/Kolkata` by the UI and notification templates (Luxon).

## 4. Autonomy pipeline

```
Planner (daily 00:30 IST) ─▶ Calendar slots for next N days (posting rules, category mix, festival & admission campaigns)
Generator (continuous)    ─▶ brief → caption (FB + IG variants, EN/HI/Hinglish) → hashtags → creative (image/carousel/reel) → safety review
Approval policy           ─▶ Autonomous mode: safe posts → SCHEDULED; flagged posts → approval queue
                             Approval mode:  all posts → PENDING_APPROVAL (approve / reject / edit / reschedule / regenerate)
Publisher                 ─▶ see §3
Analytics (every 6 h)     ─▶ post insights + account insights → daily & monthly snapshots (never deleted)
Weekly review (Mon 06:00) ─▶ performance analysis → StrategyInsight rows → updates category weights, hooks, time-slot scores
Competitor intel (weekly) ─▶ refresh public data → observations → change detection → report notification
```

If generation fails, the generator retries with the fallback provider and then a deterministic template, so a slot is never left empty silently; if everything fails the admin is notified.

### Safety policy (always on, both modes)
A rule engine plus an LLM reviewer checks every post before it is scheduled and again just before publishing:
* no fees, dates, discounts, seat availability or scholarships unless they match an **approved** `AdmissionCampaign` / `ApprovedFact` record;
* no academic-result or achievement claims unless they match an approved fact;
* no political, religious-controversy or defamatory competitor content; competitor names are never allowed in captions;
* no testimonials unless from the approved testimonial library;
* no student personal data; real-student photos only with a recorded consent flag;
* AI-generated images are labelled internally and never captioned as real students, staff or events;
* the platform has **no ad-spend capability at all** (no Marketing API scopes are requested).

## 5. AI provider layer

`AiProviderConfig` rows (encrypted keys) per capability: `text`, `image`, `video`, `voice`. Each has model, daily/monthly limits, cost ceiling, `allowPaid` flag and fallback. Every call is metered in `AiUsage`. When a quota or cost ceiling is hit the router moves to the fallback provider only if it is configured **and authorised**, otherwise it stops and notifies the admin. Paid usage never happens without `allowPaid = true`.

| Capability | Providers implemented | Free path |
|---|---|---|
| Text (strategy, captions, research, review) | Anthropic Claude (default `claude-opus-5-5`), Google Gemini, deterministic template engine | Template engine (no key), Gemini free tier |
| Image | Cloudflare Workers AI (FLUX), Google Gemini image, OpenAI-compatible, Pollinations, local brand-pattern renderer | Cloudflare free daily allocation, local renderer |
| Video | Local FFmpeg engine (image-to-video with motion, text slides, voiceover), Replicate (text/image-to-video, paid opt-in) | Local FFmpeg |
| Voice | ElevenLabs, Google Cloud TTS, silent track | Silent / provider free tiers |

Text on creatives is **never** drawn by the image model: artwork is generated clean, then headlines, CTAs, logo and contact strip are composited by the deterministic SVG + sharp template engine using bundled Noto fonts (Latin + Devanagari).

## 6. Meta integration

* Facebook Login OAuth (`/api/meta/oauth/start` → Facebook dialog → `/api/meta/oauth/callback`), state parameter bound to the admin session, short-lived → long-lived user token, page tokens from `/me/accounts`, linked Instagram professional account from `instagram_business_account`.
* Scopes requested: `pages_show_list, pages_read_engagement, pages_manage_posts, read_insights, instagram_basic, instagram_content_publish, instagram_manage_insights, business_management`. No ads scopes.
* Tokens are encrypted at rest (AES-256-GCM). A daily job calls `debug_token` to detect expiry, missing permissions and invalidation, and alerts 7 days ahead.
* Publishing: FB photo, multi-photo (unpublished photos + `attached_media`), Reels (`video_reels` start/upload/finish), Page stories; IG image, carousel, Reels, Stories via media containers with status polling and `content_publishing_limit` checks.
* Graph API version is configurable (`META_GRAPH_VERSION`, default `v26.0`).
* A **Sandbox mode** (`META_MODE=sandbox`) routes all calls to a built-in fake Graph server used by the test suite, so no test ever touches the school's real pages.

## 7. Data model (Prisma, PostgreSQL)

Users, Roles (enum + permission map), Sessions, SchoolProfile, ApprovedFact, BrandKit, BrandAsset, SocialAccount, OAuthToken, ContentCalendar, CalendarSlot, PostingRule, ContentPost, ContentVersion, AiPrompt, MediaAsset, PostMedia, GenerationJob, PublishingJob, PublishingAttempt, Competitor, CompetitorObservation, AnalyticsSnapshot (daily/monthly, post/account level), Hashtag, Campaign, AdmissionCampaign, AdmissionClass, Enquiry, TrackedLink, LinkClick, AutomationRule, StrategyInsight, Notification, NotificationChannel, AuditLog, AiProviderConfig, AiUsage, SystemSetting (STOP flag, mode).

## 8. Security

argon2id password hashing; server-side sessions in DB with httpOnly, Secure, SameSite=Strict cookies; mutating requests require a CSRF header; RBAC roles `OWNER, ADMIN, EDITOR, VIEWER`; `@fastify/helmet`, `@fastify/rate-limit` (strict on login); zod validation on every input; AES-256-GCM for API keys/tokens with a key from `.env`; audit log for every change; no secret ever sent to the frontend (keys are shown masked); `.env.example` only.

## 9. Deployment

Docker Compose services: `postgres`, `redis`, `api`, `worker`, `web`, `backup`. Named volumes for database, Redis AOF, media and backups. Health checks on every service. JSON structured logs (pino). Designed to run beside the existing school ERP on the NAS without sharing ports, networks or volumes (own Compose project name `pmma-social`, own network, one exposed port configurable, default 8090). The Cloudflare tunnel only needs one new public hostname pointing at the `web` port.
