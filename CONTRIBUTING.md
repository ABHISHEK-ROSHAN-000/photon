# Contributing to Photon

Photon is in early development. Keep changes focused on one logical change,
and preserve the product boundary described in [PRODUCT_PATCHES.md](PRODUCT_PATCHES.md).

## Setup

```bash
bun install
```

Run the app from the entry point you are changing:

```bash
bun run dev
bun run dev:desktop
bun run dev:web
```

## Checks

Run `bun run check` from the repository root before opening a pull request.
When changing GUI packages (`packages/app`, `packages/desktop`,
`packages/gui-plugins`, `packages/plugin/src/gui`, `packages/ui`, or
`packages/session-ui`), also run `bun run lint:changed`.

Tests run from package directories, not the repository root. For example:

```bash
cd packages/cli
bun run test
```

Use an isolated `PHOTON_HOME` when a test or manual check could start a service
or write user data. Never restart or replace a live Photon or OpenCode service
during development.

## Pull requests

- Target the `main` branch.
- Use a conventional title such as `fix(tui): keep the composer focused` or
  `feat(core): add bot storage`.
- Explain the user-visible effect and how you verified the change.
- Do not add release artifacts, credentials, or local plan files.

## License

By contributing, you agree that your contribution is licensed under the MIT
License in [LICENSE](LICENSE).
