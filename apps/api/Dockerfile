# syntax=docker/dockerfile:1
# Build from the repository root:  docker build -f apps/api/Dockerfile --target runner .
#   --target runner    the API server (default)
#   --target migrate   Prisma CLI + migrations: `prisma migrate deploy`

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-alpine AS base
# Lets deploy scripts prune this project's images only, never another project's on the server.
LABEL com.precizontech.project="examprep"
RUN apk add --no-cache libc6-compat openssl
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.cache/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /root/.cache/pnpm-store
RUN pnpm --filter @examprep/db generate && pnpm --filter @examprep/api build
# Self-contained folder for the migrate image (Prisma CLI + migrations, no workspace symlinks).
RUN --mount=type=cache,id=pnpm-store,target=/root/.cache/pnpm-store \
    pnpm --filter @examprep/db deploy --legacy --prod --config.auto-install-peers=false --store-dir /root/.cache/pnpm-store /out/db

FROM base AS migrate
WORKDIR /app
COPY --from=build /out/db ./
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM node:${NODE_VERSION}-alpine AS runner
LABEL com.precizontech.project="examprep"
RUN apk add --no-cache libc6-compat
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000
# Everything, dependencies included, is bundled into dist/ (scripts/build.mjs): no node_modules.
COPY --from=build /repo/apps/api/dist ./dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -qO- http://127.0.0.1:4000/health > /dev/null || exit 1
CMD ["node", "--enable-source-maps", "dist/server.js"]
