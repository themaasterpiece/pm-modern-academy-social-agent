# Deploying on the school NAS

This puts the social media agent on the NAS that already runs the school ERP. The two stay fully separate.

## How it stays out of the ERP's way

| | Social media agent | ERP |
|---|---|---|
| Compose project | `pmma-social` (fixed in `docker-compose.yml`) | its own |
| Network | `pmma-social-internal` (private) | its own |
| Volumes | `pmma-social-pgdata`, `pmma-social-redisdata`, `pmma-social-media` | its own |
| Published ports | **only 8090** (dashboard and API through nginx) | its own |
| Database and Redis | its own containers, not published on the NAS | its own |

Only run `docker compose …` commands **inside the `pmma-social` folder**. Never run `docker system prune`,
`docker volume prune` or `docker compose down -v` on the NAS: those can delete the ERP's data too.

Before you start, check that port 8090 is free: `sudo ss -ltnp | grep 8090` should print nothing. If it's taken,
set `WEB_PORT` to a free port in `.env`.

## 1. Requirements

- Docker Engine 24+ with the Compose plugin (`docker compose version`). Synology: Container Manager. QNAP: Container Station.
- About 3 GB of disk for images, plus space for media and backups.
- 2 GB of free RAM (about 1 GB is used in normal operation).
- Internet access from the NAS (Meta, AI providers, competitor websites).

## 2. Get the code

```sh
cd /volume1/docker            # or wherever the ERP's compose folders live
git clone https://github.com/themaasterpiece/pm-modern-academy-social-agent.git pmma-social
cd pmma-social
```

No git on the NAS? Download the repository as a ZIP on a computer and copy the folder over.

## 3. Create `.env`

```sh
cp .env.example .env
openssl rand -hex 24   # → POSTGRES_PASSWORD
openssl rand -hex 32   # → ENCRYPTION_KEY
openssl rand -hex 32   # → SESSION_SECRET
```

Fill in every line marked `[REQUIRED]`:

| Setting | Value |
|---|---|
| `POSTGRES_PASSWORD`, `ENCRYPTION_KEY`, `SESSION_SECRET` | the random values above |
| `APP_BASE_URL`, `PUBLIC_BASE_URL` | the tunnel address from step 5, e.g. `https://social.modernacademygaya.co.in` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | the first owner login (10+ characters) |

Leave every `[LATER]` line blank for now. **Store a copy of `ENCRYPTION_KEY` somewhere safe** (for example, a
password manager). Without it, a restored backup cannot decrypt the stored Meta tokens or AI keys.

Protect the file: `chmod 600 .env`.

## 4. Start it

```sh
mkdir -p backups && chmod 700 backups   # the backup folder must exist before the first start
docker compose up -d --build      # first build takes 5–10 minutes
docker compose ps                 # api, postgres, redis should say "healthy"
docker compose logs -f api        # Ctrl+C to stop following
```

On first start the API applies database migrations, creates the owner account, the brand kit, the default posting
schedule and the 15 researched competitor schools.

Test locally: `http://<NAS-IP>:8090`. Until the tunnel exists, signing in only works over plain HTTP if
`COOKIE_SECURE=false` is set. Set it back to `true` once the tunnel is up.

## 5. Cloudflare tunnel

Add a **public hostname** to the tunnel the ERP already uses (Cloudflare Zero Trust → Networks → Tunnels → your
tunnel → Public Hostname → Add):

| Field | Value |
|---|---|
| Subdomain / domain | e.g. `social` . `pmmodernacademy.in` |
| Service type | `HTTP` |
| URL | `localhost:8090` if cloudflared runs directly on the NAS. If cloudflared runs in Docker: `<NAS-LAN-IP>:8090` |

This adds a route without changing the ERP's routes. Then set `APP_BASE_URL` and `PUBLIC_BASE_URL` to
`https://social.modernacademygaya.co.in` in `.env`, keep `COOKIE_SECURE=true`, and run `docker compose up -d`.

**Instagram needs this.** Instagram downloads every image and video from `PUBLIC_BASE_URL`, so the address must be
public HTTPS. Only `/media/p/<random-token>` files are public; everything else requires sign-in.

Optional hardening: once the tunnel works, set `WEB_BIND=127.0.0.1` (when cloudflared runs on the NAS itself) so
port 8090 is not reachable from the LAN at all. If you want the dashboard behind Cloudflare Access (email login
before the page loads), add an Access application for the hostname, but **bypass** these paths, which Meta and
Instagram must reach without logging in: `/media/p/*`, `/r/*`, `/api/meta/oauth/callback`, `/api/public/enquiry`.

## 6. Check it

Sign in → **Settings → System health**. Every line should be green except Email until SMTP is set. "Public media
URL: reachable" confirms the tunnel works.

Then try the whole flow in sandbox mode: **Facebook Integration → Connect with Facebook** (sandbox), **Content
Calendar → Plan ahead**, **Automation Rules → Background tasks → Generate content ahead → Run now**, approve a post
in the **Approval Queue**, and watch **Publishing Logs**.

## 7. Go live

Follow [GO_LIVE.md](GO_LIVE.md): add the Meta app keys, email, and optionally AI keys, then switch `META_MODE=live`.

## Updating

```sh
cd pmma-social
docker compose exec backup /bin/sh /backup-loop.sh now   # backup first
git pull
docker compose up -d --build
```

Migrations run automatically on start. History is never deleted by an update.

## Stopping and starting

```sh
docker compose stop      # stop (data kept)
docker compose start
docker compose down      # remove containers (data kept in volumes). Never add -v.
```

Scheduled posts that came due while stopped are published when it starts again, up to 3 hours late by default.
After that they're marked **Missed** for you to reschedule, so nothing goes out at an odd time.

## Memory and CPU limits

The NAS is shared with the ERP and other apps, so every container has a cap (see `docker-compose.yml`):
worker 1200 MB, api 512 MB, postgres 384 MB, redis 128 MB, backup 256 MB, web 64 MB, and the worker and backup
have a low CPU weight, so under load they yield to the ERP and other apps. Reels are rendered one clip at a time with FFmpeg limited to 2 threads at low priority.
If a render ever needs more than the cap, only that render fails and is retried; the NAS stays responsive.
On a server with more RAM you can raise the caps in `.env` (`WORKER_MEM_LIMIT=2g`, `FFMPEG_THREADS=4`).
