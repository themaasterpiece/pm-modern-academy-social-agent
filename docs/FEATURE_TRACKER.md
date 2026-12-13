# Feature tracker

Status as of 14 December 2026. **Done** means implemented **and** covered by passing tests (see
[TEST_REPORT.md](TEST_REPORT.md)). Anything that depends on credentials not yet supplied is marked
**Done (sandbox)**: built and tested against the built-in fake service, with live verification pending.

| # | Feature | Status | Implementation | Tests | Open issues | % |
|---|---|---|---|---|---|---|
| 1 | Competitor intelligence (15+ Gaya CBSE schools) | Done | `research/competitors.ts`, seed `prisma/data/competitors.json`. Robots.txt-aware fetcher with rate limits; weekly refresh (website change detection, Instagram Business Discovery, AI discovery); unknown fields listed as unavailable | Playwright: 15 schools + sources; seed run in Docker | Follower counts, posting frequency and engagement stay "Not publicly available" until live Meta (Business Discovery) and an AI key are added | 85 |
| 2 | Monthly content calendar and dynamic mix | Done | `content/planner.ts`, posting rules, festivals/occasions, seasonal topics; mix 25/20/20/20/15 with admission-season boost | Vitest: planning, mix convergence; Playwright: day/week/month | — | 100 |
| 3 | Caption and language engine (EN/HI/Hinglish) | Done | `content/captions.ts`, `generator.ts`; AI with strict JSON schema, offline templates as fallback; Devanagari layout | Vitest: generation pipeline, text layout | Caption variety is limited until an AI key is added | 95 |
| 4 | Hashtag and local SEO engine | Done | `content/hashtags.ts`: local (Gaya, Bihar) + category + trending pool, per-platform limits | Vitest: hashtags and CTA in published captions | — | 100 |
| 5 | AI creative studio: templates and Brand Kit | Done | `creative/*`: 10 templates, 1080×1350/1080×1080/1080×1920, text drawn by SVG, never by the image model | Vitest: every template at size; Playwright: live preview; Hindi checked in Docker | — | 100 |
| 6 | AI images | Done (sandbox) | Cloudflare Workers AI / Gemini behind the router; built-in brand illustrations as fallback; always labelled AI | Vitest: router fallback | Real image providers need keys | 85 |
| 7 | Reels, video, voiceover | Done | `creative/reel.ts`: ffmpeg Reels (9:16 H.264/AAC), ElevenLabs/Replicate optional, silent fallback | Vitest: Reel format; Reels published in sandbox | ElevenLabs/Replicate need keys | 90 |
| 8 | Media library with consent rules | Done | origin types kept separate; identifiable students locked without consent; AI can't be relabelled as real | Vitest + Playwright | — | 100 |
| 9 | Meta publishing: image, carousel, Reel, Story, FB + IG | Done (sandbox) | `meta/publish.ts`, Graph v26.0, container status polling, location tag support | Vitest: each format to both platforms exactly once; Playwright: publish now in Docker | Live Graph API untested until the Meta app exists (GO_LIVE step 7) | 90 |
| 10 | Meta OAuth (no passwords) | Done (sandbox) | `meta/oauth.ts`: state-checked OAuth, long-lived and Page tokens encrypted, daily token check, optional `META_CONFIG_ID` | Playwright: sandbox connect; Vitest: expiry → EXPIRED/HELD → reconnect | Live sign-in pending credentials | 90 |
| 11 | Persistent scheduler | Done | Postgres is the source of truth, BullMQ is transport; leases, restart recovery, missed-post rule, backoff 1→60 min, failed queue, idempotency keys, 7-day duplicate block | Vitest: 18 scheduler tests | — | 100 |
| 12 | Approval and Autonomous modes | Done | settings + generator; flagged posts always wait | Vitest + Playwright | — | 100 |
| 13 | Safety controls | Done | `content/safety.ts`: fees, discounts, guarantees, results, scholarships, politics, testimonials, competitors, personal data, consent; final check before publishing; optional AI review | Vitest: 14 safety tests incl. all built-in topics | Rules are English/Hinglish keyword-based; the optional AI review adds nuance when a key exists | 95 |
| 14 | STOP ALL PUBLISHING | Done | holds jobs, blocks the publisher, audit + critical alert; resume releases | Vitest + Playwright | — | 100 |
| 15 | Analytics and weekly self-improvement | Done (sandbox) | daily/monthly snapshots (never deleted), insights ingestion, weekly review adjusting the mix within ±20% | Vitest: ingest idempotency, review bounds | Real insights need live Meta | 90 |
| 16 | Admin dashboard (15 sections + approval queue) | Done | React 19 + Tailwind 4; previews for every post | Playwright: all sections, no page errors; screenshots reviewed | — | 100 |
| 17 | AI provider settings (limits, costs, fallback) | Done | `ai/router.ts`, catalog; free-first, paid blocked by default, daily/monthly/cost caps, usage charts | Vitest: paid blocking, limits, cost, notifications | — | 100 |
| 18 | Admissions engine | Done | campaigns only from approved dates/fees/seats; edits reset approval; enquiries + webhook (last 4 phone digits only) | Vitest | — | 100 |
| 19 | Notifications: email | Done (sandbox) | nodemailer, per-event channels, daily summary, alerts | Vitest: notification on failure | Real SMTP delivery untested until credentials | 90 |
| 20 | Notifications: WhatsApp | Ready slot | channel type, UI and validation exist; sending throws "not configured" | — | Needs an authorised WhatsApp Business API provider and a small sender adapter | 30 |
| 21 | Security | Done | OAuth, AES-256-GCM, Argon2id, RBAC, CSRF, secure cookies, rate limits, zod validation, audit log, CSP | Vitest: auth, CSRF, RBAC, masking; Playwright: CSRF, viewer | — | 100 |
| 22 | Docker Compose deployment | Done | api/worker/web/postgres/redis/backup, own network/volumes, single port 8090, health checks | built and run end to end | Not yet run on the NAS itself | 95 |
| 23 | Backups and restore | Done | daily pg_dump + media archive, retention, restore script | backup + restore tested in Docker | Off-site copy is the NAS owner's setup | 100 |
| 24 | Documentation | Done | README, DEPLOY_NAS, GO_LIVE, META_SETUP, AI_PROVIDERS, ADMIN_MANUAL, BACKUP_RECOVERY, SECURITY, TROUBLESHOOTING, ARCHITECTURE, this tracker, TEST_REPORT | — | — | 100 |
