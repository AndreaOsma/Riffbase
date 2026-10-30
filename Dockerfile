# Single multi-stage Dockerfile for Riffbase.
#
# Default (Docker Hub / Compose): all-in-one SPA + API on :8080
#   docker build -t riffbase:local .
#
# Optional split images (API-only or static SPA behind your own reverse proxy):
#   docker build --target api -t riffbase-api .
#   docker build --target web -t riffbase-web .
#
# Build context: repository root.

# ---------------------------------------------------------------------------
# Frontend (Vite)
# ---------------------------------------------------------------------------
FROM node:20-alpine AS frontend
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
# Frontend unit tests (TAB editor core, GP7 round trips): a failing test fails the image build.
RUN npm test

ARG VITE_API_BASE=/api
ARG VITE_PUBLIC_BASE=/
ARG VITE_APP_RUNTIME=selfhosted
ARG VITE_APP_TITLE=Riffbase
ARG VITE_BRAND_TITLE=
ARG VITE_BAND_NAME=Band
ARG VITE_BAND_SKIN=
ARG VITE_STORAGE_PREFIX=riffbase
ARG VITE_SHOW_LANGUAGE_SELECTOR=true
ARG VITE_SAAS_PORTAL_ENABLED=false
ARG VITE_SAAS_CONTROL_PLANE=false
ARG VITE_MULTITENANCY_ENABLED=false
ARG VITE_LOCALE_FIXED=

ENV VITE_API_BASE=$VITE_API_BASE \
    VITE_PUBLIC_BASE=$VITE_PUBLIC_BASE \
    VITE_APP_RUNTIME=$VITE_APP_RUNTIME \
    VITE_APP_TITLE=$VITE_APP_TITLE \
    VITE_BRAND_TITLE=$VITE_BRAND_TITLE \
    VITE_BAND_NAME="${VITE_BAND_NAME}" \
    VITE_BAND_SKIN=$VITE_BAND_SKIN \
    VITE_STORAGE_PREFIX=$VITE_STORAGE_PREFIX \
    VITE_SHOW_LANGUAGE_SELECTOR=$VITE_SHOW_LANGUAGE_SELECTOR \
    VITE_SAAS_PORTAL_ENABLED=$VITE_SAAS_PORTAL_ENABLED \
    VITE_SAAS_CONTROL_PLANE=$VITE_SAAS_CONTROL_PLANE \
    VITE_MULTITENANCY_ENABLED=$VITE_MULTITENANCY_ENABLED \
    VITE_LOCALE_FIXED=$VITE_LOCALE_FIXED

RUN npm run build

# ---------------------------------------------------------------------------
# API only (Flask + Gunicorn)
# ---------------------------------------------------------------------------
FROM python:3.12-slim-bookworm AS api
WORKDIR /app

# Trust the homelab's internal CA: gitea.andreaosma.com (and other
# *.andreaosma.com services) resolve to an internal Tailscale IP from
# inside the cluster and present a cert chained to this private root
# instead of a public one — needed for the feedback widget's Gitea-issue
# API call. Same committed cert NixOS hosts already trust
# (infrastructure/nixos/modules/hashistack-common.nix); appended to the
# stock bundle, not replacing it, so calls to public APIs (Resend, etc.)
# keep working.
COPY deploy/homelab-root-ca.crt /usr/local/share/ca-certificates/homelab-root-ca.crt
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && update-ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

ARG INSTALL_TRANSCRIPTION=1
COPY backend/requirements-transcription.txt ./requirements-transcription.txt
RUN if [ "$INSTALL_TRANSCRIPTION" = "1" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends ffmpeg \
      && rm -rf /var/lib/apt/lists/* \
      && pip install --no-cache-dir -r requirements-transcription.txt \
      && pip install --no-cache-dir --no-deps basic-pitch==0.4.0; \
    fi

COPY backend/ ./
# Dependencias de las extensiones opcionales (backend/extensions/*/requirements.txt), si las hay.
RUN for req in extensions/*/requirements.txt; do \
      [ -f "$req" ] && pip install --no-cache-dir -r "$req"; \
    done; true

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    RIFFBASE_DB_PATH=/data/riffbase.db

# Slim base packages lag Debian security between python image rebuilds
# (Trivy CI gate on CRITICAL/HIGH CVEs with a fix available otherwise
# blocks the deploy — 2026-10-01: libexpat1 2.5.0-1+deb12u3, fixed in
# deb12u4). Upgrade after the pip layers so those stay cached.
#
# CACHEBUST: the CI build uses a persistent registry-backed buildx cache
# (--cache-from/--cache-to type=registry). Without a fresh value on this
# layer, `apt-get upgrade` keeps replaying the first resolution forever.
# The workflow passes the image tag on every run. Same reason as the
# Alpine upgrade in the web stage.
ARG CACHEBUST=unset
RUN echo "cachebust=${CACHEBUST}" \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

EXPOSE 8080
CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "2", "--threads", "4", "--timeout", "120", "app:app"]

# ---------------------------------------------------------------------------
# Web only (nginx + SPA)
# ---------------------------------------------------------------------------
FROM nginx:1.27-alpine AS web

# Base image's Alpine packages can lag behind Alpine's own security repo
# between nginx upstream rebuilds (Trivy CI gate on CRITICAL/HIGH CVEs with
# a fix available otherwise blocks every deploy until nginx re-publishes the
# tag) — patch at build time instead of waiting on upstream.
#
# CACHEBUST: the CI build uses a persistent registry-backed buildx cache
# (--cache-from/--cache-to type=registry), so without something forcing this
# layer to invalidate, `apk upgrade` silently keeps reusing whatever it
# resolved on the FIRST run forever — new CVE fixes landing in Alpine's repo
# later never actually get pulled in, defeating the point of upgrading at
# build time at all (see 2026-09-20: CVE-2026-45447/66046/76956/76957 still
# failing the Trivy gate on an image built long after Alpine had shipped the
# fixes). The workflow passes a fresh value (the commit SHA) on every run.
ARG CACHEBUST=unset
RUN echo "cachebust=${CACHEBUST}" && apk update && apk upgrade --no-cache

ARG NGINX_CONF=deploy/nginx-static.conf
COPY deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY ${NGINX_CONF} /etc/nginx/conf.d/default.conf
COPY --from=frontend /app/dist /usr/share/nginx/html

EXPOSE 80

# ---------------------------------------------------------------------------
# All-in-one (default): SPA served by Flask + API on :8080
# ---------------------------------------------------------------------------
FROM api AS allinone

COPY --from=frontend /app/dist /app/static

ENV RIFFBASE_STATIC_DIR=/app/static

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD python -c "import urllib.request,sys;sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=3).getcode()==200 else 1)"
