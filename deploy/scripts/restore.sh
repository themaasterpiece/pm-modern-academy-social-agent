#!/bin/sh
# Restore a database dump (and optionally a media archive) into the running stack.
# Usage (from the project folder on the NAS):
#   sh deploy/scripts/restore.sh backups/db/pmma-YYYYMMDD-HHMM.dump [backups/media/media-YYYYMMDD-HHMM.tar.gz]
# The api and worker are stopped during the restore and started again afterwards.
set -eu
DUMP="${1:?path to .dump file}"
MEDIA="${2:-}"
[ -f "$DUMP" ] || { echo "Not found: $DUMP"; exit 1; }
echo "This REPLACES the current database with $DUMP. Type RESTORE to continue:"; read ans
[ "$ans" = "RESTORE" ] || { echo "Cancelled"; exit 1; }
docker compose stop worker api web
docker compose exec -T postgres sh -c 'dropdb -U pmma --if-exists pmma_restore_old; psql -U pmma -d postgres -c "ALTER DATABASE pmma RENAME TO pmma_restore_old" && createdb -U pmma pmma'
docker compose exec -T postgres pg_restore -U pmma -d pmma --no-owner < "$DUMP"
if [ -n "$MEDIA" ]; then
  docker run --rm -v pmma-social-media:/data/media -v "$(cd "$(dirname "$MEDIA")" && pwd)":/in alpine sh -c "rm -rf /data/media/* && tar -C /data -xzf /in/$(basename "$MEDIA")"
fi
docker compose up -d
echo "Restored. The previous database is kept as pmma_restore_old until you drop it:"
echo "  docker compose exec postgres dropdb -U pmma pmma_restore_old"
