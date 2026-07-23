# License strategy — Riffbase open + premium

## Decision (2026)

**Adopted model: open core / source-available + commercial service.**

| Layer | License | Who can use it |
|-------|---------|----------------|
| Musical core (songs, rehearsal, setlists, calendar) | PolyForm Noncommercial 1.0.0 (current) | Non-commercial use, self-host, contributions |
| Hosted service (e.g. riffbase.org) | Commercial terms of service | Subscribing customers |
| Premium org features (panel, fleet, billing) | Same repo; enabled only with `APP_RUNTIME=saas` + `SAAS_CONTROL_PLANE=1` | Organization subscribers |

## Why not pure OSI (MIT/Apache) yet

- Protects against direct commercial forks of the full product.
- The copyright holder (Andrea Osma Rafael) can commercialize hosting and premium without conflict.
- Indie communities can audit, self-host, and contribute under NC terms.

## Recommended public messaging

> **Riffbase is source-available** under PolyForm Noncommercial. The code is open to study, use non-commercially, and self-host. Managed hosting and Organization features are an optional **commercial service**.

Avoid saying only "open source" without nuance until a dual-license path is evaluated.

## Future evolution (optional)

1. **Dual license:** MIT core + proprietary premium in a separate module.
2. **CLAs** for contributors if migrating to MIT.
3. **Enterprise license** for venues that want self-hosted premium without NC.

## Relation to tiers

| Tier | Code | Service |
|------|------|---------|
| Community | Self-host NC | Free hosting with operator limits |
| Band Pro | Self-host NC | Paid dedicated instance |
| Organization | NC + saas panel | Fleet + billing + reporting |

See [TERMS.md](TERMS.md) and [PRIVACY.md](PRIVACY.md).
