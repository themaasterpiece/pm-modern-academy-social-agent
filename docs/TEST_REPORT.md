# Test report

**Date:** 14 December 2026 (IST) · **Commit:** see `git log` · **Mode:** META_MODE=sandbox (built-in fake Graph API). Nothing was published to real accounts.

## Summary

| Suite | Where it ran | Result |
|---|---|---|
| API, scheduler, engine and unit tests (Vitest) | Node 22, PostgreSQL 16, Redis 7 | **101 / 101 passed** (about 30 s) |
| Browser tests (Playwright, Chromium) | against the full **Docker Compose stack** on port 8090 | **15 / 15 passed** (about 35 s) |
| Type checks | `tsc --noEmit` for API and dashboard | clean |
| Production build | dashboard (Vite), API (tsc), both Docker images | succeeded |

## Manual checks

| Check | Result |
|---|---|
| Every dashboard section opened in Chromium at 1440×900 with screenshots; no page errors and no failed API calls | ✅ (found and fixed a refetch loop on the dashboard and a `/media` route clash) |
| Full sandbox flow in dev: plan → generate 5 posts → approve → publish now; Image, Carousel, Story and Reel each published on Facebook **and** Instagram (8 jobs) | ✅ |
| Same flow inside Docker (publishing from the worker container through nginx and the API) | ✅ |
| Hindi (Devanagari) creative rendered inside the container: conjuncts and matras shaped correctly with Noto fonts | ✅ |
| Reels rendered with the container's ffmpeg (6.1) | ✅ (System health shows ffmpeg) |
| Daily backup job run on demand: database dump plus media archive | ✅ |
| Restore: deleted all posts, ran `restore.sh`, all 39 posts back and the stack healthy | ✅ |
| Stack restart: migrations re-applied idempotently, seed skipped existing data, scheduled jobs recovered | ✅ |
| Competitor seed: 15 schools, each affiliation number checked on CBSE SARAS | ✅ |

## Not tested (needs Ravi's credentials)

| Item | Why | How it will be checked |
|---|---|---|
| Real Meta Graph API (live mode) | needs the school's Meta app and Page | GO_LIVE.md step 7: one authorised test post |
| Pexels, Pixabay, Cloudflare Workers AI, Azure Speech, Gemini, Claude, Replicate (real accounts) | need API keys. The wire formats are tested against local fake servers | Settings → AI providers → **Test** for each key ([CREDENTIALS_PLAN.md](CREDENTIALS_PLAN.md)) |
| SMTP email delivery | needs SMTP credentials | Notifications → Delivery channels → **Test** |
| Cloudflare tunnel and Instagram fetching media from it | needs the NAS and tunnel | System health → Public media URL: reachable |

## Bugs found by testing and fixed

1. "Aap" (Hinglish "you") was flagged as the AAP political party, blocking normal posts. The rule is now case-sensitive and context-based.
2. "Summer heat safety" was planned in December. Topics now have seasons.
3. Every sandbox publish failed (HTTP 415). Added the form-encoded body parser.
4. The PATCH of a post wiped its CTA link. Fixed.
5. The dashboard refetched in a loop (timestamp in the URL). Fixed.
6. The dashboard route `/media` clashed with the public media path. Renamed to `/media-library`.
7. A built-in topic ("just a roll number") was blocked as student personal data. The rule now needs an actual number, and a test runs every built-in topic through the safety rules.
8. The Facebook caption repeated "Contact the school office". Fixed.
9. Prisma downloaded its migration engine at container start (fails offline). It's now baked into the image, built for the runtime's OpenSSL.
10. The tip card ignored its call-to-action. It's now drawn.
11. Backups were world-readable. They're now owner-only.
12. Built-in provider rows stored in the database meant "skip the built-in fallback" was ignored. The router now skips built-ins by name, so stock photos are tried before the plain illustration.
13. Auto-downloaded stock photos would have been re-used as if they were admin-approved photos. They're now tagged and excluded, and each stock item is used only once in 6 months.

## Automated tests

### Browser (Playwright)

| File | Test | Result |
|---|---|---|
| 01-auth | sign-in › redirects to login and rejects a wrong password | ✅ pass |
| 01-auth | signed-in admin sees all 15 sections | ✅ pass |
| 01-auth | API refuses writes without the CSRF token | ✅ pass |
| 02-connect | connects Facebook and Instagram through the | ✅ pass |
| 03-content | plan → generate → approve → publish › plans the calendar and generates posts for approval | ✅ pass |
| 03-content | plan → generate → approve → publish › previews a post and approves it | ✅ pass |
| 03-content | plan → generate → approve → publish › publishes an approved post now and logs success on both platforms | ✅ pass |
| 04-stop-all | STOP ALL PUBLISHING holds everything until resumed | ✅ pass |
| 05-pages | calendar has day, week and month views | ✅ pass |
| 05-pages | studio renders a template preview with deterministic text | ✅ pass |
| 05-pages | media upload keeps an identifiable-student photo locked without consent | ✅ pass |
| 05-pages | competitor research lists at least 15 verified Gaya schools with sources | ✅ pass |
| 05-pages | settings switches operating mode and never shows API keys | ✅ pass |
| 05-pages | every section loads without a page error | ✅ pass |
| 06-rbac | a viewer can look but cannot approve, publish or stop | ✅ pass |

### API, scheduler, engine, AI services, unit (Vitest)

| File | Test | Result |
|---|---|---|
| api | authentication and sessions rejects wrong passwords without revealing whether the email exists | ✅ pass |
| api | authentication and sessions sets an httpOnly, SameSite=Strict session cookie | ✅ pass |
| api | authentication and sessions requires a session for API routes | ✅ pass |
| api | authentication and sessions requires the CSRF header on state-changing requests | ✅ pass |
| api | authentication and sessions logout invalidates the session server-side | ✅ pass |
| api | authentication and sessions rate-limits repeated login attempts | ✅ pass |
| api | role-based access viewers can read but not change anything | ✅ pass |
| api | role-based access editors can stop publishing but cannot approve, manage providers or resume | ✅ pass |
| api | role-based access admins cannot create owners | ✅ pass |
| api | settings and secrets validates and audits settings changes | ✅ pass |
| api | settings and secrets never returns provider API keys, only a masked hint | ✅ pass |
| api | settings and secrets paid providers get a default monthly cost ceiling | ✅ pass |
| api | AI provider router never uses a paid provider without authorisation and falls back to free ones | ✅ pass |
| api | AI provider router uses the offline template engine when asked and nothing else is available | ✅ pass |
| api | content generation pipeline (offline providers) approval mode: generates copy and creative, then waits for approval | ✅ pass |
| api | content generation pipeline (offline providers) autonomous mode: schedules safe posts automatically | ✅ pass |
| api | content generation pipeline (offline providers) story creatives are 1080×1920 | ✅ pass |
| api | content generation pipeline (offline providers) approve schedules the post; reject records a reason | ✅ pass |
| api | content generation pipeline (offline providers) editing creates a version and can be restored | ✅ pass |
| api | safety policy blocks Fees only ₹1200 per month! | ✅ pass |
| api | safety policy blocks Get 20% off on admission this week | ✅ pass |
| api | safety policy blocks Guaranteed admission for every child | ✅ pass |
| api | safety policy blocks Our school had 3 district toppers in CBSE results | ✅ pass |
| api | safety policy blocks Vote for BJP in the coming election | ✅ pass |
| api | safety policy blocks Here is what one parent says: “Best school in Gaya by far” - Mrs Sharma | ✅ pass |
| api | safety policy blocks Roll number 23 scored well | ✅ pass |
| api | safety policy allows ordinary Hinglish ("aap" is not a political party) | ✅ pass |
| api | safety policy allows figurative use of "roll number" (no actual number) | ✅ pass |
| api | safety policy every built-in topic passes the safety rules on its own | ✅ pass |
| api | safety policy blocks competitor names | ✅ pass |
| api | safety policy blocks admission announcements without an approved campaign | ✅ pass |
| api | safety policy blocks real photos of identifiable students without consent | ✅ pass |
| api | admissions any change to dates or fees removes approval | ✅ pass |
| api | admissions enquiry webhook needs the secret and stores only the last 4 phone digits | ✅ pass |
| api | media library photos of identifiable students are not usable until consent is documented | ✅ pass |
| api | media library rejects disallowed file types | ✅ pass |
| api | media library AI images cannot be relabelled as real school photos | ✅ pass |
| api | health and dashboard health endpoint reports db and redis | ✅ pass |
| api | health and dashboard dashboard returns alerts and counts | ✅ pass |
| api | health and dashboard encrypt helper is used for stored tokens | ✅ pass |
| scheduler | publishing to Facebook and Instagram (sandbox Graph API) publishes a IMAGE to both platforms exactly once | ✅ pass |
| scheduler | publishing to Facebook and Instagram (sandbox Graph API) publishes a CAROUSEL to both platforms exactly once | ✅ pass |
| scheduler | publishing to Facebook and Instagram (sandbox Graph API) publishes a STORY to both platforms exactly once | ✅ pass |
| scheduler | publishing to Facebook and Instagram (sandbox Graph API) adds hashtags and the platform's CTA to the caption | ✅ pass |
| scheduler | publishing to Facebook and Instagram (sandbox Graph API) does not publish before the scheduled time | ✅ pass |
| scheduler | publishing to Facebook and Instagram (sandbox Graph API) scheduling the same post twice creates no duplicate jobs (idempotency key) | ✅ pass |
| scheduler | retries and failures retries a transient error with backoff, then succeeds | ✅ pass |
| scheduler | retries and failures fails permanently on a non-retryable error and alerts the admin | ✅ pass |
| scheduler | retries and failures gives up after the maximum attempts | ✅ pass |
| scheduler | retries and failures an expired token marks the account EXPIRED and later jobs wait (HELD) | ✅ pass |
| scheduler | retries and failures token health check flags expiring tokens | ✅ pass |
| scheduler | restart recovery recovers a job whose worker died mid-publish without double posting | ✅ pass |
| scheduler | restart recovery crash after Meta accepted the post: stored externalId prevents a second post | ✅ pass |
| scheduler | restart recovery re-queues jobs lost from Redis | ✅ pass |
| scheduler | restart recovery marks long-overdue jobs MISSED instead of posting them late | ✅ pass |
| scheduler | duplicate and safety protection refuses to publish identical content twice within 7 days | ✅ pass |
| scheduler | duplicate and safety protection final safety check blocks content edited to include fees | ✅ pass |
| scheduler | STOP ALL PUBLISHING holds every waiting job, blocks the publisher, and resumes cleanly | ✅ pass |
| engine | calendar planning plans slots from the posting rules at the right IST times, idempotently | ✅ pass |
| engine | analytics and self-improvement ingests insights for published posts and keeps history | ✅ pass |
| engine | analytics and self-improvement weekly review adjusts the mix within bounds and never deletes history | ✅ pass |
| engine | creative engine renders photo_headline at the platform size as JPEG | ✅ pass |
| engine | creative engine renders tip_card at the platform size as JPEG | ✅ pass |
| engine | creative engine renders admission_poster at the platform size as JPEG | ✅ pass |
| engine | creative engine renders festival at the platform size as JPEG | ✅ pass |
| engine | creative engine renders quote at the platform size as JPEG | ✅ pass |
| engine | creative engine renders achievement at the platform size as JPEG | ✅ pass |
| engine | creative engine renders carousel_cover at the platform size as JPEG | ✅ pass |
| engine | creative engine renders carousel_content at the platform size as JPEG | ✅ pass |
| engine | creative engine renders carousel_end at the platform size as JPEG | ✅ pass |
| engine | creative engine renders story at the platform size as JPEG | ✅ pass |
| engine | creative engine renders a Reel that meets Instagram's format rules | ✅ pass |
| aiservices | art direction turns a scene into a photographic brief with safe framing and stock queries | ✅ pass |
| aiservices | art direction varies the shot by seed and adapts the layout for 9:16 | ✅ pass |
| aiservices | art direction removes 'looking at camera' style posing from scene ideas | ✅ pass |
| aiservices | art direction names brand colours | ✅ pass |
| aiservices | provider wire formats (local fake servers, no real keys) Cloudflare FLUX.2 sends multipart form data at ~1 MP and decodes the image | ✅ pass |
| aiservices | provider wire formats (local fake servers, no real keys) Cloudflare FLUX.1 schnell sends JSON with 8 steps | ✅ pass |
| aiservices | provider wire formats (local fake servers, no real keys) Azure Speech sends escaped SSML with an Indian voice and returns MP3 | ✅ pass |
| aiservices | provider wire formats (local fake servers, no real keys) Pexels: picks a large-enough photo and an HD portrait video file, with attribution | ✅ pass |
| aiservices | provider wire formats (local fake servers, no real keys) Pixabay: uses key param, safesearch and downloads (no hotlinking) | ✅ pass |
| aiservices | creatives with stock media and AI images without stock or AI keys, photo posts still use the built-in illustration | ✅ pass |
| aiservices | creatives with stock media and AI images uses a licensed stock photo first, records the licence and never re-uses it | ✅ pass |
| aiservices | creatives with stock media and AI images ai_first uses the AI image provider with the art-directed prompt, then marks it | ✅ pass |
| aiservices | creatives with stock media and AI images allowBuiltin:false skips the built-in illustration so the next source can be tried | ✅ pass |
| aiservices | creatives with stock media and AI images builds a Reel from stock footage with text overlays, voiceover timing and licence records | ✅ pass |
| unit | crypto round-trips AES-256-GCM and uses a fresh IV each time | ✅ pass |
| unit | crypto rejects tampered ciphertext | ✅ pass |
| unit | crypto masks secrets | ✅ pass |
| unit | crypto compares in constant time | ✅ pass |
| unit | time zone stores IST wall-clock times as UTC | ✅ pass |
| unit | time zone formats UTC as IST | ✅ pass |
| unit | retry backoff grows exponentially with jitter and caps at 60 minutes | ✅ pass |
| unit | content mix default mix matches the brief's groups | ✅ pass |
| unit | content mix converges on the target mix over many picks and avoids repeats | ✅ pass |
| unit | text layout shrinks and wraps text to fit | ✅ pass |
| unit | text layout measures Devanagari by grapheme cluster | ✅ pass |
| unit | RBAC restricts roles | ✅ pass |
| unit | RBAC enforces password strength | ✅ pass |
| unit | structured output helpers builds a strict JSON schema | ✅ pass |
| unit | structured output helpers extracts JSON from prose | ✅ pass |

## How to re-run

```sh
pnpm test                                              # Vitest (needs PostgreSQL database pmma_test and Redis)
E2E_BASE_URL=http://localhost:8090 E2E_PASSWORD=... pnpm e2e   # Playwright against a sandbox-mode stack
```
