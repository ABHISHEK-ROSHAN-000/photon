# Photon

Photon is a local-first AI staff for your computer. It runs as a local daemon with a desktop app, CLI, and TUI, and keeps its data under `~/.photon`.

Photon is an independent product codebase. It uses an open source coding engine as an internal foundation, but it is not an upstream fork and has no hosted Photon account, update, or telemetry service.

## Status

Photon is in early development. Phase 0 establishes product identity and isolation; the bot domain, connectors, vault, audit, and memory APIs are built milestone by milestone. Interfaces may change.

## Install

```bash
# macOS, Linux, or WSL (recommended)
curl -fsSL https://raw.githubusercontent.com/ABHISHEK-ROSHAN-000/photon/main/install | bash

# or with a package manager
npm install -g photon
brew install ABHISHEK-ROSHAN-000/tap/photon   # macOS/Linux CLI
brew install --cask photon-desktop            # macOS desktop app
scoop install photon                          # Windows CLI
```

The install script puts `photon` in `~/.photon/bin` and adds it to your PATH. Pin a version with `--version v0.1.0`, or install a locally built binary with `--binary /path/to/photon`. Requires a release on GitHub; until the first tagged release, build from source (below).

Desktop builds are published on the [releases page](https://github.com/ABHISHEK-ROSHAN-000/photon/releases): `.dmg` for macOS, `.exe` for Windows, `.AppImage`/`.deb`/`.rpm` for Linux. Packaged builds auto-update from GitHub Releases (`PHOTON_UPDATES=0` opts out).

Run the daemon at login and back up your Photon home:

```bash
photon service install     # start at login (Scheduled Task / systemd user unit / launchd)
photon backup create       # snapshot database, vault key, config, bots and memory
photon backup verify ./photon-backup-<timestamp>
```

## Requirements

- Bun 1.4 or newer (from source)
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

Tagged releases (`v*`) publish CLI archives and desktop installers via `.github/workflows/release.yml`; the installer downloads from GitHub Releases. Desktop builds check GitHub Releases for updates (`PHOTON_UPDATES=0` disables); `photon upgrade` stays disabled until Photon publishes its own update packages.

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
