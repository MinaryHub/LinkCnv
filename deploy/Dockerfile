# ---- UI build
FROM node:22-alpine AS ui
WORKDIR /ui
RUN corepack enable
COPY ui/package.json ui/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui/ .
RUN pnpm build

# ---- runtime (arm64 & amd64)
FROM python:3.12-slim AS runtime
ENV PYTHONUNBUFFERED=1 LINKCNV_DATA=/data LINKCNV_UI_DIR=/app/ui LINKCNV_PROFILES=/app/profiles
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY core/pyproject.toml core/
COPY core/linkcnv core/linkcnv
# GPIO + I2C (pi) and CANopen (can) drivers belong to the product: fail the build if they don't install
RUN pip install --no-cache-dir "./core[pi,can]"
COPY profiles/ profiles/
COPY --from=ui /ui/dist ui/
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD curl -fs http://127.0.0.1:8080/api/health || exit 1
CMD ["linkcnv", "--host", "0.0.0.0", "--port", "8080"]
