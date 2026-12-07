/**
 * Process-local registry of secret values that must never appear in logs or
 * streamed events. The daemon's Vault registers each secret it holds; output
 * sinks (log formatter, event feed) scrub registered values to `[REDACTED]`.
 *
 * Values stay registered for the life of the process even after the entry is
 * removed from the vault — forgetting a secret early would reopen the leak
 * window for text already in flight. Short strings are ignored: redacting
 * three-character "secrets" would mangle ordinary output.
 */
const MIN_SECRET_LENGTH = 8
const REDACTED = "[REDACTED]"

const secrets = new Set<string>()

export function registerSecret(value: string) {
  if (value.length >= MIN_SECRET_LENGTH) secrets.add(value)
}

export function registerSecrets(values: Iterable<string>) {
  for (const value of values) registerSecret(value)
}

export function containsRegisteredSecret(text: string): boolean {
  for (const secret of secrets) {
    if (text.includes(secret)) return true
  }

  return false
}

export function redactString(text: string): string {
  if (secrets.size === 0) return text

  let result = text

  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    if (result.includes(secret)) result = resultAll(result, secret)
  }

  return result
}

function resultAll(text: string, secret: string) {
  return text.split(secret).join(REDACTED)
}
