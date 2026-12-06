# Changelog

## Unreleased

### Phase 1 - Bot domain + API

- Added the Bot domain: schema (`Bot.Info`, events), core service with workspace
  scaffolding, pinned session per bot, reset with 30-day archived-session
  retention, exactly-one-primary enforcement, and per-bot tool allowlists
  (reader preset excludes write/send tools at materialization).
- Added the experimental Bot API (`/api/experimental/bot`: list, create, get,
  update, remove, prompt, interrupt, reset, setPrimary, pending, log), typed
  client methods, and regenerated clients.
- Wired real CLI commands: `photon bots list|new|show|prompt|reset|primary|remove`.
- `Agent.Info` and agent config gained an optional `tools` allowlist.

### Phase 0 - Photon identity

- Created an independent Photon repository and product identity.
- Renamed the CLI command, user data directory, service names, window identity,
  and desktop application identity to Photon.
- Moved local service authentication to the `photon` username.
- Updated the terminal, desktop, and web branding for Photon.
- Disabled built-in hosted provider loading and removed automatic hosted update
  checks.
- Disabled hosted release downloads and made the installer accept only a local
  `--binary`.
- Kept internal package names and the existing configuration filename until a
  product migration is designed.
