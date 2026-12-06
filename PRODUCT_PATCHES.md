# Photon product changes

Photon is a product codebase built from an imported open source engine, not a
long-lived upstream fork. This file records the deliberate differences that
must survive future imports so the product boundary stays intact.

## Product identity

- The product, CLI command, data directory, desktop application, and service
  names are Photon. The service authentication username is always `photon`.
- The default local port is `27182`, with Photon-specific channel fallbacks.
- `PHOTON_HOME` selects an isolated data and service root.
- User-visible strings and assets use Photon branding. Internal
  `@opencode/*` workspace package names remain as implementation details.
- The configuration filename remains `opencode.json` until a migration is
  designed. Do not document or write a `photon.json` file.

## Hosted services

- Built-in hosted provider loading is disabled. Photon does not contact the
  hosted account, Go, Console, model catalog, changelog, or update services.
- The desktop packaging configuration has no publish or update feed.
- `photon upgrade` fails unless development explicitly sets
  `PHOTON_UPDATES=1`; even then it only exercises the local update machinery.
- The installer accepts a local `--binary` only. There is no release download
  path until Photon artifacts exist.

## Product domain

- The bot API is a facade over the existing session engine. Sessions remain
  internal and are not the product-level conversation model.
- New product APIs use `/api/bot`, `/api/connector`, `/api/vault`,
  `/api/audit`, and `/api/memory`. The `/api/session` endpoints remain an
  internal engine surface.
- Credentials belong in an encrypted vault, not in plaintext configuration or
  the legacy credential store.
- Reader bots must physically lack send and write tools. Approvals, audit,
  kill switch, and backup/restore are first-class product requirements.
- Routines reuse the automation engine but are exposed as product routines.

## Repository

- This repository has its own initial commit and no upstream git history,
  tags, or remote.
- Do not upload `docs/PHOTON_PLAN.md`.

## Phase 1 — Bot domain

- Bots are a facade over the session engine: `Bot` service (core) owns bot rows,
  workspaces under `<photon-home>/agents/<bot-id>/workspace`, and the pinned
  session pointer. `Bot.prompt`/`interrupt` delegate to `Session.*`.
- A bot's agent is defined by a generated `opencode.json` in its workspace
  (agent id `bot`), so persona/model/tools/permissions survive restarts through
  normal config discovery. `AGENTS.md` in the workspace carries the persona.
- Tool allowlists are enforced at snapshot materialization (`Tool.Policy.allow`):
  advertisement and execution are both limited, and the synthetic Code Mode
  `execute` tool needs its own allow entry. Reader preset allowlist:
  `read`, `glob`, `grep`, `webfetch`, `websearch`.
- The Bot HTTP API starts **experimental** (`/api/experimental/bot`, client
  `experimental.bot.*`) per repo policy for new endpoints. Graduate it to
  `/api/bot` when the surface stabilizes (move the route, drop the
  `experimental.` identifier prefix, note it in CHANGELOG).
- Bot events (`bot.created|updated|removed|primary.changed`) are defined in
  `@opencode/schema/bot` and published on the bus, but are not yet in the public
  event manifest: adding them there also requires the plugin SDK event surface
  to learn the types (Phase 2 work).
- Reset archives the old pinned session and records it on the bot row;
  `Bot.purgeArchived` (hourly sweep node) removes archived sessions older than
  30 days.

## Deferred Phase 0 items

- Desktop icon assets are still the imported originals. Regenerate them later;
  app identity, titles, metainfo, and protocols already use Photon.
- Built-in theme IDs remain `opencode` and `opencode-classic` for configuration
  compatibility. The TUI theme list and settings display them as Photon and
  Photon Classic; a migration to new IDs needs an alias design first.
- The bundled desktop CLI resource name remains `opencode-cli` internally.
  The installed command is `photon`.

## Phase 0 verification (2026-12-06)

- `bun run check` passes (lint + typecheck across all packages).
- `bun script/lint-changed.ts <base>` passes for the GUI packages in scope.
- CLI package tests pass in full (479 pass, 21 skip).
- UI package tests pass in full (696 pass).
- TUI package tests: 1786 pass, 17 skip, 4 fail. The 4 failures are in
  `test/plugin-source.test.ts` (missing-package reload watching and Node ESM
  graph reload). They reproduce identically on the pushed Phase 0 commit in
  this Windows + Node 24.15 environment and are pre-existing here, not a
  Phase 0 regression.
- Isolated daemon verified with a temporary `PHOTON_HOME`: `photon start`
  binds the configured port (27182 family), `photon service status` reports
  it, `/api/info` returns 200 with `photon` Basic auth, and `photon config set
  port` / `config get port` round-trips. Only loopback connections were open.
- TUI verified standalone against an isolated `PHOTON_HOME`.
- Desktop verified via `bun run dev:desktop` against an isolated user-data
  dir: window became visible and the background service became ready.
