# Troubleshooting

Start with **Settings → System health**, then the logs:

```sh
cd pmma-social
docker compose ps
docker compose logs --tail 200 api
docker compose logs --tail 200 worker
```

| Symptom | Likely cause | Fix |
|---|---|---|
| `docker compose up` says "set POSTGRES_PASSWORD in .env" | `.env` missing or the line empty | `cp .env.example .env` and fill in the `[REQUIRED]` lines |
| api keeps restarting, log says `ENCRYPTION_KEY must be 64 hex characters` | wrong key format | `openssl rand -hex 32` |
| "port is already allocated" | 8090 used by something else (maybe the ERP) | set `WEB_PORT=8091` (or another free port) and update the tunnel route |
| Sign-in page reloads without error, or "Please sign in" right after signing in | `COOKIE_SECURE=true` while using plain `http://` | use the HTTPS tunnel address, or set `COOKIE_SECURE=false` only for a LAN test |
| Too many attempts (429) on sign-in | rate limit | wait 5 minutes |
| "Connect with Facebook" button greyed out | `META_APP_ID`/`META_APP_SECRET` missing in live mode | add them, `docker compose up -d` |
| Meta says "URL blocked" / redirect URI error | redirect URI not added exactly | add `PUBLIC_BASE_URL` + `/api/meta/oauth/callback` (shown on Facebook Integration → API health) |
| Instagram not found after connecting | Instagram isn't a Professional account linked to the Page, or it wasn't selected on Meta's screen | link it, then **Reconnect** and select both |
| "Missing permissions" on an integration | a permission was switched off on Meta's screen | **Reconnect** and allow all |
| Instagram posts fail with "media URI doesn't meet our requirements" | Instagram can't download from `PUBLIC_BASE_URL` | System health → Public media URL must be green; check the tunnel and that `PUBLIC_BASE_URL` is the public HTTPS address |
| Posts stuck on **Held** | STOP ALL is on, or the account needs reconnecting | Resume publishing / Reconnect. Held posts then go out automatically |
| Posts marked **Missed** | the NAS or app was off more than 3 hours past the post time | reschedule from Publishing Logs → Failed queue (or the calendar) |
| A post failed | see the error in Publishing Logs → job | fix the cause, then **Retry**. Temporary errors retry automatically with backoff |
| "Background worker" red in System health | worker container stopped | `docker compose up -d worker`, check `docker compose logs worker` |
| Nothing generated for upcoming days | worker down, or no posting slots | check the worker; Automation Rules → Posting schedule; Calendar → Plan ahead; Background tasks → Generate content ahead → Run now |
| AI captions all look template-like | no AI provider configured, or limits reached | Settings → AI providers & costs: add Gemini (free), check Usage and limits |
| Post blocked by the safety policy | text mentions fees, results, a competitor, etc. without an approved fact or campaign | edit the text, or add the fact (Brand Kit → Approved facts) / approve the campaign, then **Re-check** |
| Reels fail to render | ffmpeg problem | System health → FFmpeg; `docker compose logs worker` |
| Hindi text shows boxes | fonts missing (custom image) | use the provided image (it installs Noto fonts) |
| Email not arriving | SMTP settings | System health → Email; Notifications → Delivery channels → Test. For Gmail use an App Password |
| Disk nearly full | media and backups | lower `BACKUP_KEEP_DAYS`, move `BACKUP_DIR`, delete unused media in the Media Library |

## Useful commands

```sh
docker compose restart api worker                 # restart the app (not the database)
docker compose exec backup /bin/sh /backup-loop.sh now
docker compose exec postgres psql -U pmma         # database shell (careful)
docker compose logs -f --since 10m worker
```

Emergency stop without the dashboard: `docker compose stop worker`. Nothing is published while the worker is
stopped. Starting it again resumes, following the late-post rule.
