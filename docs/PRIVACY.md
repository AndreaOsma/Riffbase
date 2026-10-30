# Privacy policy — self-hosted Riffbase

_Last updated: 2026-10-03_

This policy covers **self-hosted Riffbase** — the Docker image, Windows
installer, and Android APK you run yourself. It explains what that means for
your data, in plain terms. The public copy is
[https://riffbase.org/privacy-selfhost](https://riffbase.org/privacy-selfhost).
(Looking for the managed/hosted service instead?
See [docs/saas/PRIVACY.md](saas/PRIVACY.md) and
[https://riffbase.org/privacy](https://riffbase.org/privacy).)

## Who runs this

Riffbase is developed by Andrea Osma Rafael ([andreaosma.com](https://andreaosma.com)).
For a self-hosted instance, the developer does not operate any server that
collects your data — there is no central Riffbase backend involved at all.

## Where your data lives

Every self-hosted instance — Docker container, Windows installer, or the
Android app pointed at your own instance — stores songs, lyrics, scores,
recordings, setlists, calendar events, member accounts and settings in a
**SQLite database that belongs to you**: the Docker volume you mount, or
`%LOCALAPPDATA%\Riffbase\` for the Windows installer (see
[docs/desktop-windows.md](desktop-windows.md)). The developer has no access
to that database, no copy of it, and no way to see your data.

## Who is responsible for the data

Whoever runs the instance is the data controller for the people who use it,
and requests to access, correct, or delete data go to them. The developer
cannot handle those requests because there is no access to the data. If you
run Riffbase for other people (a school, another band), you may need your
own privacy notice for them.

## Optional third-party integrations

All opt-in, configured with your own credentials, in environment variables
or **Ajustes**. None are required for songs, scores, setlists, or calendar.

- **Resend (password reset emails).** If you set `RIFFBASE_RESEND_API_KEY`,
  "Forgot your password?" emails are sent through your own Resend account.
  Unset, the feature still works via the CLI (`flask reset-password`) —
  nothing is sent anywhere. See the [README](../README.md#authentication).
- **External SSO / reverse proxy** (Authelia, Authentik, oauth2-proxy,
  Tailscale Serve, Cloudflare Access, ...). Riffbase trusts a header your
  proxy injects; the proxy, not Riffbase, handles the actual authentication
  and whatever data that involves.
- **Cloudflare Access (optional Members sync).** Only used if you set
  `CF_ACCESS_ACCOUNT_ID` / `CF_ACCESS_API_TOKEN` to sync your own Zero Trust
  directory. Talks directly to Cloudflare's API with your token.
- **Instagram (optional social feed / cross-posting).** Only active if you
  configure `META_APP_ID` / `META_APP_SECRET` and connect an account from
  **Redes sociales**. Uses standard Meta OAuth; tokens are stored in your
  own database.
- **Google Drive (optional recording linking).** Only active if you connect
  it from **Ajustes**. Uses standard Google OAuth; tokens are stored in your
  own database.

## Analytics and tracking

None. Self-hosted Riffbase has no third-party analytics SDK, no ads, and no
trackers of any kind — nothing phones home to the developer.

## Data sharing

The developer does not collect, receive, or have access to your instance's
data. Nothing is shared with third parties beyond the integrations you
explicitly configure above, and only with the providers you chose.

## Your control over your data

Everything lives in an instance you run, so you control retention and
deletion directly: delete the SQLite file, the Docker volume, or uninstall
the Windows/Android app, and the data is gone.
[docs/DOCKER.md](DOCKER.md) and [docs/RUNBOOK.md](RUNBOOK.md) cover backup
and restore if you want a copy first.

## Children's privacy

Riffbase is not directed at children and is not intended for use by anyone
under the age required by their local law to manage their own consent for
this kind of app.

## Changes to this policy

Updates are published at this same path in the repository, with the "last
updated" date above kept current.

## Contact

For privacy questions about self-hosted Riffbase, use the same channel as
[SECURITY.md](../SECURITY.md) (GitHub Security Advisories on this repo, or a
private channel published on [andreaosma.com](https://andreaosma.com)).
