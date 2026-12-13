# Implementation plan

Repository layout

```
apps/api        Fastify API + BullMQ worker (same codebase, two entrypoints)
  prisma/       schema.prisma, migrations, seed
  src/
    config/     env parsing (zod)
    lib/        db, redis, crypto, logger, time (IST/UTC), errors
    auth/       sessions, RBAC, CSRF
    routes/     one module per dashboard area
    ai/         provider router, text/image/video/voice adapters, prompts
    creative/   brand templates (SVG), sharp compositor, FFmpeg reel engine
    content/    strategy mix, planner, caption + hashtag engines, safety policy
    meta/       OAuth, Graph client, FB + IG publishers, insights, sandbox fake Graph
    scheduler/  dispatcher, publisher worker, recovery, backoff
    research/   competitor intelligence (web research, robots-aware fetcher, IG business discovery)
    analytics/  ingestion, snapshots, weekly review / self-improvement
    notify/     email (SMTP), in-app, WhatsApp-ready channel interface
    jobs/       BullMQ queues + repeatable job registry
  test/         vitest unit + integration tests (real Postgres + Redis)
apps/web        React + Vite + Tailwind dashboard
e2e             Playwright browser tests
deploy          Docker Compose, nginx, backup scripts
docs            architecture, manuals, tracker, test reports
```

## Phases

| Phase | Scope | Exit criteria |
|---|---|---|
| 1 | Environment, structure, architecture, plan, tracker | Docs in `docs/` |
| 2 | Prisma schema + migrations + seed; auth (sessions, RBAC, CSRF, rate limit); crypto; AI provider router + adapters; caption/hashtag engines; creative engine (sharp + SVG, FFmpeg reels) | `vitest` green on auth, crypto, providers (mocked HTTP), creative rendering |
| 3 | Dashboard SPA: all 15 sections, calendar day/week/month, AI Content Studio, post preview | Pages load against live API |
| 4 | Meta OAuth, token health, FB/IG publishers, sandbox Graph; dispatcher, publisher, retries, duplicates, recovery, STOP ALL | Integration tests: schedule → publish (sandbox), retry, duplicate, restart, stop |
| 5 | Competitor intel (seeded with real cited research), analytics ingestion + snapshots, weekly review, admissions engine, notifications | Tests + seeded data visible |
| 6 | Dockerfiles, Compose, nginx, backup/restore, health checks, monitoring endpoint | `docker compose up` healthy, backup/restore verified |
| 7 | Playwright E2E + full test report, docs and manuals | Test report in `docs/TEST_REPORT.md` |

## Things that need Ravi (cannot be done autonomously)

1. A GitHub repository to keep the code.
2. A Meta developer app (App ID/secret), Business verification / App Review for `pages_manage_posts` and `instagram_content_publish` if the app is used beyond its own admins, and an admin to click "Connect" in the OAuth screen.
3. API keys for AI providers (Anthropic, Cloudflare Workers AI, optional others) and their spending limits.
4. SMTP credentials for email notifications.
5. Approved facts: fees, admission dates, results, achievements, testimonials, contact numbers, real school photos with consent.
6. A public hostname on the Cloudflare tunnel for media URLs (Instagram must fetch images from a public HTTPS URL).
7. Go-ahead before deploying to the NAS.
