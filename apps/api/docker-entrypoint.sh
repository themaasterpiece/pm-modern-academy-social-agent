#!/bin/sh
set -e
case "$1" in
  api)
    echo "Applying database migrations…"
    ./node_modules/.bin/prisma migrate deploy
    echo "Seeding defaults (idempotent)…"
    ./node_modules/.bin/tsx prisma/seed.ts || echo "Seed step failed; continuing (the server bootstraps defaults itself)."
    exec node dist/server.js ;;
  worker)
    exec node dist/worker.js ;;
  migrate)
    exec ./node_modules/.bin/prisma migrate deploy ;;
  *)
    exec "$@" ;;
esac
