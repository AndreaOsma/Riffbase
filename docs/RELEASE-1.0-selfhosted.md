# Release Checklist (v1.0, self-hosted)

Use this checklist for a same-day self-hosted release without assuming any specific private infrastructure.

## Before release

1. **Back up SQLite** from the current environment (path from `STUDIO_DB_PATH`).
2. **Review frontend build vars** (`VITE_*`) for production:
   - `VITE_APP_RUNTIME=selfhosted`
   - `VITE_API_BASE=/api` (or your reverse-proxy prefix)
   - branding (`VITE_BAND_NAME`, `VITE_APP_TITLE`, `VITE_BRAND_STUDIO_TITLE`)
3. **Secrets**: ensure API tokens are only in server-side env/secret manager.
4. **TLS/domain**: valid certificate and correct DNS target.
5. **Cloudflare Access (if used)**:
   - app policy covers the Studio hostname
   - Access headers are forwarded to backend

## During release

1. Run your normal deployment workflow and wait for success.
2. Hard-refresh browser cache (or use private window).
3. Run a short smoke test:
   - login and dashboard load
   - repertoire list + song detail
   - score open/save/reload
   - calendar create/edit
   - setlist link from event
   - members/settings
   - API health endpoint

## After release

1. Tag/version in git (for example `v1.0.0`).
2. Share release note with the band (URL + hard refresh note).
3. Watch API logs for early 4xx/5xx spikes.
