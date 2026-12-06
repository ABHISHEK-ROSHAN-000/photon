# Changelog

## Unreleased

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
