#!/bin/sh
# Runs inside the `backup` container. Once a day (BACKUP_HOUR_IST, default 02:00 IST)
# it writes a compressed database dump and a media archive to /backups, then deletes
# backups older than BACKUP_KEEP_DAYS. Run once immediately with: docker compose exec backup /bin/sh /backup-loop.sh now
set -eu
umask 077   # backups contain encrypted tokens and enquiry data: owner-only
KEEP="${BACKUP_KEEP_DAYS:-30}"
HOUR="${BACKUP_HOUR_IST:-2}"

run_backup() {
  ts=$(TZ=Asia/Kolkata date +%Y%m%d-%H%M)
  mkdir -p /backups/db /backups/media
  echo "[backup] $ts database…"
  pg_dump -Fc -f "/backups/db/pmma-$ts.dump.tmp" && mv "/backups/db/pmma-$ts.dump.tmp" "/backups/db/pmma-$ts.dump"
  echo "[backup] $ts media…"
  tar -C /data -czf "/backups/media/media-$ts.tar.gz.tmp" media && mv "/backups/media/media-$ts.tar.gz.tmp" "/backups/media/media-$ts.tar.gz"
  find /backups/db /backups/media -type f -mtime "+$KEEP" -delete
  echo "[backup] $ts done"
}

if [ "${1:-}" = "now" ]; then run_backup; exit 0; fi

last=""
echo "[backup] scheduler started: daily at ${HOUR}:00 IST, keeping ${KEEP} days"
while true; do
  h=$(TZ=Asia/Kolkata date +%H | sed 's/^0//'); d=$(TZ=Asia/Kolkata date +%Y%m%d)
  if [ "${h:-0}" -eq "$HOUR" ] && [ "$last" != "$d" ]; then
    run_backup || echo "[backup] FAILED at $(date)"
    last="$d"
  fi
  sleep 300
done
