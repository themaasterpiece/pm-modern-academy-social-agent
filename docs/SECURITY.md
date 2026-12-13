# Security checklist

## Built in

| Control | How |
|---|---|
| No Facebook passwords | Meta OAuth only. The sign-in happens on Meta's page; the dashboard has no field for it |
| Secrets at rest | Meta tokens and AI keys encrypted with AES-256-GCM (`ENCRYPTION_KEY`). Keys are never sent to the browser, only masked hints |
| Secrets in config | only in `.env` on the NAS (git-ignored). Nothing is hard-coded; the frontend contains no keys |
| Passwords | Argon2id hashes. Minimum length and strength rules |
| Sessions | random server-side sessions; cookie `HttpOnly`, `SameSite=Strict`, `Secure` behind HTTPS; expire after `SESSION_TTL_HOURS` (72) |
| CSRF | every write needs the session's CSRF token header |
| Brute force | sign-in limited to 8 attempts per 5 minutes per IP; global API rate limit |
| Roles | Owner, Admin, Editor, Viewer, checked on every API route |
| Audit log | logins, approvals, publishing, STOP/resume, settings, provider and paid-usage changes, user changes, Meta connections |
| Input validation | every request body validated (zod); uploads restricted by type and checked by content |
| Headers | helmet on the API; nginx adds CSP, `X-Frame-Options: DENY`, `nosniff`, referrer and permissions policies |
| Public surface | only `/media/p/<unguessable token>` files (for Instagram), `/r/<code>` tracked links, the OAuth callback and the token-protected enquiry webhook work without sign-in |
| Network | Postgres and Redis are not published on the NAS. Only nginx on `WEB_PORT` is |
| Child safety | identifiable student photos are unusable without recorded consent; AI images can't be labelled as real; student personal data is blocked by the safety policy |
| Content safety | rules block unapproved fees, discounts, admission or result claims, guarantees, scholarships, political content, testimonials, competitor names and personal data. Approval mode by default; STOP ALL |
| Spending | paid AI off by default, monthly cost caps, no access to ad accounts or budgets (the app requests no ads permissions) |

## Your checklist at install

- [ ] `POSTGRES_PASSWORD`, `ENCRYPTION_KEY`, `SESSION_SECRET` are fresh random values (`openssl rand -hex 32`)
- [ ] `chmod 600 .env`, and a copy of `ENCRYPTION_KEY` is stored in a password manager
- [ ] the dashboard is reached through the Cloudflare tunnel (HTTPS) with `COOKIE_SECURE=true`
- [ ] optional: `WEB_BIND=127.0.0.1` so port 8090 isn't reachable on the LAN; Cloudflare Access in front of the dashboard (with the bypass paths from DEPLOY_NAS.md)
- [ ] the first owner password was changed after first sign-in; each person has their own account
- [ ] Editors and Viewers get only the access they need
- [ ] backups are copied off the NAS
- [ ] Meta App Secret only in `.env`; the Meta app has only the permissions in META_SETUP.md
- [ ] Notifications email works (failures and token warnings reach a person)

## Every few months

- [ ] review **User Management**, deactivate people who left
- [ ] look through the **Audit log** (Publishing Logs → Audit log)
- [ ] update: `git pull && docker compose up -d --build`
- [ ] test a restore on a spare machine
