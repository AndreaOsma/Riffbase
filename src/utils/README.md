# Recommended `src/` layout (Riffbase)

Quick guide for where each file should live under `src`.

## Main rule

- If it is a visible screen/feature: `modules/`.
- If it is reusable and cross-cutting: `utils/`.
- If it is global app orchestration: `app/`.
- If it wraps API / use cases: `services/`.
- If it is musical domain (score/TAB/XML): `domain/musicxml/` (or `musicxml/` while migrating).
- If it adapts a complex third-party library: `integrations/osmd/` (or `osmd/` while migrating).

## Target structure (proposed)

- `modules/` -> UI features.
- `utils/` -> small cross-cutting helpers.
- `app/` -> global SPA orchestration.
- `services/` -> use cases / API access.
- `domain/musicxml/` -> pure musical logic.
- `integrations/osmd/` -> OpenSheetMusicDisplay adapter.

Note: you do not need to rename everything today. Migrate incrementally while keeping import compatibility.

## `modules/` (UI features)

Should contain controllers/views per feature:

- Main screen or section render.
- Feature events (click/input/change) and local state for that screen.
- User flow for that feature (create/edit/list in that view).

Should avoid:

- Generic helpers that several features could share.
- Non-UI domain parsing/transform logic.
- Direct third-party wrappers that are cross-feature.

Typical examples:

- `modules/songs/*`
- `modules/calendar.ts`
- `modules/settings-page.ts`

## `utils/` (cross-cutting helpers)

Should contain small reusable pieces:

- Simple network helpers (`fetchJson`, `fetchOk`).
- Sanitization, formatting, light conversions.
- Reusable UI primitives (dialogs, toasts, base shortcuts).

Should avoid:

- Becoming a catch-all for whole features.
- Owning a full screen or its routing.
- Orchestrating global app bootstrap.

Tip:

- If it grows too large or has complex persistent state, consider moving it to `app/`, `services/`, or `modules/`.

## `app/` (global orchestration)

Should contain:

- Global app session state/transitions.
- Cross-feature coordination (global dock, rehearsal session, runtime branding).
- Wiring for components that live for the whole SPA lifetime.

Should avoid:

- Logic that is highly specific to a single feature (that belongs in `modules/feature`).

## `services/` (use cases and backend access)

Should contain:

- Domain/API-oriented operations (`list`, `create`, `update`, etc.).
- Data contracts and request/response adaptation.

Should avoid:

- Rendering HTML or manipulating the DOM.
- Mixing concrete UI handlers.

## `musicxml/` (pure musical domain)

Should contain:

- XML parsing, TAB <-> MusicXML conversion, transposition, pitch utilities.
- Musical logic reusable across features.

Should avoid:

- Screen/routing dependencies.
- Coupling to one concrete feature.

## `osmd/` (specialized external integrations)

Should contain:

- Adapters for complex third-party libraries (e.g. OpenSheetMusicDisplay).
- A typed, stable API for the rest of the app.

Should avoid:

- Leaking library internals to the rest of the codebase.

## Quick checklist before creating a new file

1. This paints or controls a concrete screen -> `modules/`.
2. This is used by 2+ features and does not depend on a view -> `utils/`.
3. This coordinates global SPA state -> `app/`.
4. This is a business/API operation -> `services/`.
5. This is musical logic (XML/TAB/pitch/playback) -> `musicxml/`.
6. This wraps a complex external library -> integration folder (`osmd/`).

## Convention for `apps/*` (other monorepo frontends)

In other frontend apps in the monorepo, keep the same criteria:

- `modules` = UI features
- `utils` = cross-cutting helpers
- `app` = global orchestration
- `services` = data access / use cases
- `domain` or specialized folders (like `musicxml`) = pure business logic
- `integrations` (or a dedicated folder like `osmd`) = third-party adapters

Consistency over perfection: avoid moving files for style alone; move when it improves clarity and reduces coupling.
