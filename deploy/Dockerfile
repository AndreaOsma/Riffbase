# Frontend: Vite production build + nginx gateway (proxies /api to the api service).
# Build context: repository root (apps/music-studio).

FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src

# Defaults for docker-compose (same host, nginx → api:8080)
ARG VITE_API_BASE=/api
ARG VITE_PUBLIC_BASE=/
ARG VITE_APP_RUNTIME=selfhosted
ARG VITE_APP_TITLE=Studio — Scores
ARG VITE_BRAND_STUDIO_TITLE=
ARG VITE_BAND_NAME=
ARG VITE_STORAGE_PREFIX=music-studio
ARG VITE_SHOW_LANGUAGE_SELECTOR=true
ARG VITE_BILLING_ENABLED=false
ARG VITE_SAAS_PORTAL_ENABLED=false
ARG VITE_MULTITENANCY_ENABLED=false
ARG VITE_LOCALE_FIXED=

ENV VITE_API_BASE=$VITE_API_BASE \
    VITE_PUBLIC_BASE=$VITE_PUBLIC_BASE \
    VITE_APP_RUNTIME=$VITE_APP_RUNTIME \
    VITE_APP_TITLE=$VITE_APP_TITLE \
    VITE_BRAND_STUDIO_TITLE=$VITE_BRAND_STUDIO_TITLE \
    VITE_BAND_NAME=$VITE_BAND_NAME \
    VITE_STORAGE_PREFIX=$VITE_STORAGE_PREFIX \
    VITE_SHOW_LANGUAGE_SELECTOR=$VITE_SHOW_LANGUAGE_SELECTOR \
    VITE_BILLING_ENABLED=$VITE_BILLING_ENABLED \
    VITE_SAAS_PORTAL_ENABLED=$VITE_SAAS_PORTAL_ENABLED \
    VITE_MULTITENANCY_ENABLED=$VITE_MULTITENANCY_ENABLED \
    VITE_LOCALE_FIXED=$VITE_LOCALE_FIXED

RUN npm run build

FROM nginx:1.27-alpine

COPY deploy/nginx-app.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
