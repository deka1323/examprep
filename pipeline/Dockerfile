# syntax=docker/dockerfile:1
# Build from the repository root:  docker build -f pipeline/Dockerfile .
#
# The engine runs from its source tree (/app/pipeline/src) so it finds the shared contracts at
# /app/packages/shared/contracts, exactly as in the repository.

FROM python:3.13-slim AS runner
# Lets deploy scripts prune this project's images only, never another project's on the server.
LABEL com.precizontech.project="examprep"
COPY --from=ghcr.io/astral-sh/uv:0.12.23 /uv /usr/local/bin/uv
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PATH=/app/pipeline/.venv/bin:$PATH \
    PREFECT_HOME=/tmp/prefect \
    PREFECT_SERVER_ANALYTICS_ENABLED=false
WORKDIR /app/pipeline

# Dependencies first (cached until the lock file changes), then the engine itself.
COPY pipeline/pyproject.toml pipeline/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-install-project
COPY pipeline/src ./src
COPY packages/shared/contracts /app/packages/shared/contracts
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev

RUN useradd --system --uid 10001 --home-dir /nonexistent engine
USER engine
CMD ["python", "-m", "examprep_engine.serve"]
