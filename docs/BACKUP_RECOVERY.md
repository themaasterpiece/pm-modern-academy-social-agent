# Backups and recovery

## What is backed up

The `backup` container runs every day at **02:00 IST** (`BACKUP_HOUR_IST`) and writes to `BACKUP_DIR` (default
`./backups` inside the project folder):

| File | Contains |
|---|---|
| `backups/db/pmma-YYYYMMDD-HHMM.dump` | the whole database: posts, calendar, settings, users, analytics history, audit log, encrypted tokens and keys |
| `backups/media/media-YYYYMMDD-HHMM.tar.gz` | uploaded photos, rendered creatives and Reels |

Backups older than `BACKUP_KEEP_DAYS` (default 30) are deleted. The files are readable only by their owner.

**Not in the backup:** `.env`. Keep a copy of `.env`, and especially `ENCRYPTION_KEY`, in a password manager. A
database restored with a different `ENCRYPTION_KEY` works, but stored Meta tokens and AI keys must then be re-entered.

## Copy backups off the NAS

A backup on the same disk doesn't protect against disk failure. Point `BACKUP_DIR` at a folder that your NAS
already syncs off-site (Synology Hyper Backup, QNAP HBS, or rclone to Google Drive), or add the `backups` folder to
an existing backup task.

## Back up now

```sh
docker compose exec backup /bin/sh /backup-loop.sh now
```

Do this before every update.

## Restore

```sh
sh deploy/scripts/restore.sh backups/db/pmma-20261214-0200.dump backups/media/media-20261214-0200.tar.gz
```

It asks you to type `RESTORE`, stops the app, keeps the current database as `pmma_restore_old`, restores the dump
(and the media, if given), and starts everything again. Check that the dashboard looks right, then remove the old
copy:

```sh
docker compose exec postgres dropdb -U pmma pmma_restore_old
```

This was tested on 14 Dec 2026: posts were deleted, then restored from the backup, and all 39 came back.

## Moving to a new NAS

1. Copy the project folder, including `.env` and `backups/`, to the new NAS.
2. `docker compose up -d --build`, wait until healthy.
3. Run the restore command with the latest dump and media archive.
4. Point the Cloudflare tunnel hostname at the new NAS.

## Disaster checklist

| Problem | What to do |
|---|---|
| Wrong post published | Delete it on Facebook/Instagram, press STOP ALL, find the cause in Publishing Logs and the audit log |
| Database corrupted | Restore the latest dump |
| Media lost | Restore the media archive (the second argument of restore.sh) |
| `.env` lost | Recreate it from `.env.example`. With the old `ENCRYPTION_KEY` everything works; without it, reconnect Facebook and re-enter AI keys |
| Meta access revoked | Facebook Integration → Reconnect. Held posts resume automatically |
