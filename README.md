# Photon

Photon is a local-first AI staff for your computer. It runs as a local daemon with a desktop app, CLI, and TUI, and keeps its data under `~/.photon`.

Photon is an independent product codebase. It uses an open source coding engine as an internal foundation, but it is not an upstream fork and has no hosted Photon account, update, or telemetry service.

## Status

Photon is in early development. Phase 0 establishes product identity and isolation; the bot domain, connectors, vault, audit, and memory APIs are built milestone by milestone. Interfaces may change.

## Requirements

- Bun 1.4 or newer
- Windows, macOS, or Linux
- A model provider API key or a compatible local endpoint

No hosted Photon account is required.

## Develop

```bash
bun install
bun run dev
```

`bun run dev` opens the terminal UI. Other entry points:

```bash
bun run dev:desktop   # Electron desktop app
bun run dev:web       # Browser UI
```

Photon uses `~/.photon` for its data and service state. The local server listens on port `27182` by default, with channel fallbacks when that port is busy. Basic auth uses the username `photon`.

Set `PHOTON_HOME` to run an isolated instance without touching your normal Photon data or service. Set `PHOTON_PASSWORD` to choose the local password for an isolated run.

## Build

Build the CLI from its package directory:

```bash
cd packages/cli
bun run build
```

Install a binary you built locally:

```bash
./install --binary /path/to/photon
```

Photon does not publish release artifacts yet, so the installer has no download mode and `photon upgrade` is disabled. Builds are not auto-updated.

The desktop app is built and packed from `packages/desktop`:

```bash
cd packages/desktop
bun run build
bun run pack
```

## Configuration

Photon reads the existing JSON configuration format. Global data and service state live under `~/.photon`; project configuration stays with the project. Do not put credentials in configuration files. The vault and connector APIs are part of the product roadmap.

## Security

Photon is designed around local ownership: bots, routines, approvals, audit, and credentials stay on your machine. Hosted provider and updater integrations are disabled by default.

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for upstream attribution.
