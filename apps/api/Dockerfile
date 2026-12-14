# syntax=docker/dockerfile:1.7
# API + worker image. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t pmma-social-api .
FROM node:22-bookworm-slim AS node

# Shared OS layer: the build and runtime stages use the same base, so Prisma's
# engines are compiled for the same OpenSSL the app runs with.
FROM ubuntu:24.04 AS os
ENV DEBIAN_FRONTEND=noninteractive CHECKPOINT_DISABLE=1
# ffmpeg renders Reels; Noto fonts render English and Hindi text on creatives.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fonts-noto-color-emoji fontconfig tini ca-certificates openssl curl tzdata \
 && rm -rf /var/lib/apt/lists/* && fc-cache -f \
 && (userdel -r ubuntu 2>/dev/null || true) && groupadd -g 1000 node && useradd -u 1000 -g node -m node
COPY --from=node /usr/local/bin/node /usr/local/bin/node

FROM os AS build
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN ln -s /usr/local/lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack \
 && corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter api...
COPY apps/api apps/api
WORKDIR /repo/apps/api
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN pnpm exec prisma generate \
 && pnpm run build \
 && pnpm --filter api deploy --legacy /out \
 && cp -r dist prisma prisma.config.ts /out/
# Bake Prisma's schema engine (used by `migrate deploy`) into the image so the NAS never downloads it at start-up.
RUN cd /out && ./node_modules/.bin/prisma version | grep -i "schema engine"

FROM os AS runtime
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY apps/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# Brand font for the school name (Cinzel Decorative, SIL OFL). A licensed Algerian can be added via ./fonts (see fonts/README.md).
COPY apps/api/assets/fonts/ /usr/share/fonts/truetype/pmma/
RUN chmod -R a+rX /usr/share/fonts/truetype/pmma && fc-cache -f >/dev/null
RUN chmod 755 /usr/local/bin/docker-entrypoint.sh && mkdir -p /data/media && chown node:node /data /data/media /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 MEDIA_ROOT=/data/media
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--", "docker-entrypoint.sh"]
CMD ["api"]
