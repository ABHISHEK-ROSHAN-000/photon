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
