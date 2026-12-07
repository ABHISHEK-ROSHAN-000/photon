# Photon security model

Photon is local-first: your bots, conversations, routines, memory, and credentials live on your machine under `~/.photon`. There is no Photon account, no hosted sync, and no telemetry. The daemon binds to loopback by default and requires its local password (Basic auth user `photon`) for API access.

## No sandbox

Photon does **not** sandbox bot tool execution. Bots run with your user account's privileges on purpose — they are your staff, working in your real projects. The controls are:

- **Tool allowlists per bot** — a reader-preset bot physically does not have write/send tools; a custom-preset bot only has the tools you listed.
- **Approvals** — sensitive actions ask first, per bot ("always allow" is saved per bot, never globally). Unattended routines and delegated children deny asks instead of prompting into the void, and shell is always denied there.
- **Secrets stay out of models** — connector credentials live in the encrypted vault (AES-256-GCM; master key DPAPI-wrapped on Windows). Access tokens exist in daemon memory only and are never shown to bots, transcripts, logs, or API responses. Registered secrets are redacted from logs and the public event stream.
- **Memory hygiene** — bot memory writes are scanned for injection patterns, invisible Unicode, and registered secrets.

If a bot should not be *able* to do something, take the tool away (reader preset), don't rely on approvals alone.

## Backups contain secrets

`photon backup create` bundles the database snapshot, the vault key, and the service config (which holds the local password). Treat a backup folder exactly like your Photon home: encrypt it before storing it anywhere else.

## Google connector

Google uses *your own* OAuth client (Desktop app type). The client secret and refresh token go into the vault; access tokens stay in memory. Disconnecting revokes the grant at Google and deletes every stored secret. If your Google Cloud project is in Testing mode, Google expires refresh tokens after 7 days — publish the app or reconnect.

## Reporting

See [SECURITY.md](../SECURITY.md) for vulnerability reporting.
