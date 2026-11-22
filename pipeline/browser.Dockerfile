# syntax=docker/dockerfile:1
# Build from the repository root:  docker build -f pipeline/browser.Dockerfile .
#
# Headless Chromium for the content engine, served by `playwright run-server`. It runs in its own
# container on a network of its own, so the browser never shares a network with the database,
# Redis or Prefect. The version must equal the engine's playwright package
# (pipeline/pyproject.toml): client and server speak the same protocol version. Only the
# headless shell of Chromium is installed (no Firefox/WebKit, no headed Chrome).

FROM node:24-bookworm-slim AS runner
# Lets deploy scripts prune this project's images only, never another project's on the server.
LABEL com.precizontech.project="examprep"
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /opt/browser
RUN npm install --omit=dev --no-audit --no-fund --no-update-notifier playwright@1.65.1 \
    && npx playwright install --with-deps --only-shell chromium \
    && npm cache clean --force \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10002 --create-home browser
USER browser
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD node -e "require('net').connect(3000,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"
CMD ["/opt/browser/node_modules/.bin/playwright", "run-server", "--port", "3000", "--host", "0.0.0.0"]
