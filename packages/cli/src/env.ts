import { Config } from "effect"

// Every environment variable the CLI reads, in one place. Consumers yield
// these instead of touching process.env so the full surface stays visible,
// typed, and redacted where secret.

// The Photon server password: sent by clients connecting to an explicit
// --server, and adopted by a manually run or standalone server. Legacy
// names are still honored for existing installs.
export const password = Config.Redacted("PHOTON_PASSWORD").pipe(
  Config.orElse(() => Config.Redacted("OPENCODE_PASSWORD")),
  Config.orElse(() => Config.Redacted("OPENCODE_SERVER_PASSWORD")),
  Config.withDefault(undefined),
)

const secretNames = new Set(["PHOTON_PASSWORD", "OPENCODE_PASSWORD", "OPENCODE_SERVER_PASSWORD"])

export function session() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && !secretNames.has(entry[0]),
    ),
  )
}

export * as Env from "./env"
