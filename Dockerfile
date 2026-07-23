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

ARG VITE_API_BASE=/api
ARG VITE_PUBLIC_BASE=/
ARG VITE_APP_RUNTIME=selfhosted
ARG VITE_APP_TITLE=Riffbase
ARG VITE_BRAND_TITLE=
ARG VITE_BAND_NAME=Band
ARG VITE_BAND_SKIN=
ARG VITE_STORAGE_PREFIX=riffbase
ARG VITE_SHOW_LANGUAGE_SELECTOR=true
ARG VITE_BILLING_ENABLED=false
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
    VITE_BILLING_ENABLED=$VITE_BILLING_ENABLED \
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

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    RIFFBASE_DB_PATH=/data/riffbase.db

EXPOSE 8080
CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "2", "--threads", "4", "--timeout", "120", "app:app"]

# ---------------------------------------------------------------------------
# Web only (nginx + SPA)
# ---------------------------------------------------------------------------
FROM nginx:1.27-alpine AS web

ARG NGINX_CONF=deploy/nginx-static.conf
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
