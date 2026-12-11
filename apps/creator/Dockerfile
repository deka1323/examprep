# syntax=docker/dockerfile:1
# Build from the repository root:  docker build -f apps/creator/Dockerfile .

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-alpine AS build
RUN apk add --no-cache libc6-compat
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.cache/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /root/.cache/pnpm-store
RUN pnpm --filter @examprep/creator build

FROM node:${NODE_VERSION}-alpine AS runner
# Lets deploy scripts prune this project's images only, never another project's on the server.
LABEL com.precizontech.project="examprep"
RUN apk add --no-cache libc6-compat
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
# Standalone output: the server plus only the files it traced (monorepo layout preserved).
COPY --from=build /repo/apps/creator/.next/standalone ./
COPY --from=build /repo/apps/creator/.next/static ./apps/creator/.next/static
COPY --from=build /repo/apps/creator/public ./apps/creator/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -qO- http://127.0.0.1:3000/sign-in > /dev/null || exit 1
CMD ["node", "apps/creator/server.js"]
