# Contributing

Thanks for helping improve this project.

## Before you start

- For **large** changes (new features, API shape, big refactors), open an **issue** first so direction can be agreed.
- Keep pull requests **focused**: one logical change per PR is easier to review.

## Checklist

- `npm run build` passes for the Vite frontend.
- Python API: run tests if present (`python -m unittest` from `backend` or your CI command).
- If you change Docker assets: from `deploy/`, `docker compose config` and `docker compose build` should succeed (see [DOCKER.md](DOCKER.md)).
- Match existing code style and naming in the files you touch.

## Secret scans (`git grep`, etc.)

A broad search for `password|secret|token|api_key` will still match **benign** strings:

- **`.gitignore`** comments and folder names like `secrets.saas/`.
- **`import secrets`** (Python stdlib) and **`secrets.token_hex`** for random slugs.
- **`CF_ACCESS_API_TOKEN`** read from **`os.environ`** (no literal API key in source).
- **HTML meta** `app-write-token` / `letras-write-token` — empty placeholders; real values are injected at runtime by the host page, not committed.
- **`write_token`** in Jinja — server-rendered form field name, not a hardcoded credential.
- **Minified JS** under `ios/**/App/public/assets/` — Capacitor build output; minified code matches many substrings. The repo `.gitignore` ignores `ios/`; if `ios/` was **committed before** that rule, remove it from the index (without deleting your working copy) with `git rm -r --cached ios/`, then commit. Regenerate locally with `npm run build` and `npx cap sync ios` when you need the iOS project.

## License

By contributing, you agree your contributions are licensed under the [PolyForm Noncommercial License 1.0.0](../LICENSE), the same terms as the rest of the project (noncommercial use; see the license text for permitted purposes and notices).
