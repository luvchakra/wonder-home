# WonderHome web app for Google Cloud Run (docs/hosting.md).
# Build from the repository root, once per environment, because Next inlines
# NEXT_PUBLIC_* values into the browser bundle at build time:
#
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_SUPABASE_URL=... \
#     --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=... \
#     --build-arg NEXT_PUBLIC_SITE_URL=https://test.home.wonderapps.biz \
#     --build-arg WONDERHOME_ENV=test -t wonderhome-web .
#
# Only public values are build arguments. Secrets (SUPABASE_SERVICE_ROLE_KEY,
# CRON_SECRET, ...) reach the running service from Secret Manager, never the
# image. The root Dockerfile is the separate portal worker.

# Google's mirror of the Docker Hub image: no Docker Hub pull limits in CI.
ARG NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim

# 1. Dependencies, from the manifests only, so a code change reuses this layer.
FROM ${NODE_IMAGE} AS deps
WORKDIR /repo
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/portal-worker/package.json apps/portal-worker/
COPY packages/core/package.json packages/core/
RUN npm ci --no-audit --no-fund --ignore-scripts

# 2. The build.
FROM deps AS build
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG WONDERHOME_ENV=production
ARG WONDERHOME_COMMIT_SHA=
ENV NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL} \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY} \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    WONDERHOME_ENV=${WONDERHOME_ENV} \
    WONDERHOME_COMMIT_SHA=${WONDERHOME_COMMIT_SHA} \
    NEXT_OUTPUT=standalone \
    NODE_ENV=production
COPY . .
RUN npm run build -w apps/web \
 && cp -r apps/web/public apps/web/.next/standalone/apps/web/public \
 && mkdir -p apps/web/.next/standalone/apps/web/.next \
 && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static

# 3. The runtime: the traced server only, as a non-root user.
FROM ${NODE_IMAGE} AS runtime
ARG WONDERHOME_ENV=production
ARG WONDERHOME_COMMIT_SHA=
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8080 \
    WONDERHOME_ENV=${WONDERHOME_ENV} \
    WONDERHOME_COMMIT_SHA=${WONDERHOME_COMMIT_SHA}
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
USER node
EXPOSE 8080
WORKDIR /app/apps/web
CMD ["node", "server.js"]
