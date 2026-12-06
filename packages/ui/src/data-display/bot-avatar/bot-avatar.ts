export const BOT_AVATAR_SILHOUETTES = ["circle", "pebble", "droplet", "arch", "triangle", "squircle", "bean"] as const

export type BotAvatarSilhouette = (typeof BOT_AVATAR_SILHOUETTES)[number]

export const BOT_AVATAR_COLORS = [
  "violet",
  "blue",
  "teal",
  "green",
  "orange",
  "pink",
  "red",
  "yellow",
  "brown",
  "slate",
] as const

export type BotAvatarColor = (typeof BOT_AVATAR_COLORS)[number]

export interface BotAvatarSpec {
  readonly silhouette: BotAvatarSilhouette
  readonly color: BotAvatarColor
  readonly seed: number
}

/** Parses a stored `silhouette:color:seed` avatar spec. Returns undefined for anything malformed. */
export function parseBotAvatarSpec(value: string | undefined): BotAvatarSpec | undefined {
  if (!value) return undefined

  const [silhouette, color, seed, ...rest] = value.split(":")

  if (rest.length > 0) return undefined

  // SAFETY: includes() checked the segment against the closed silhouette list.
  if (!BOT_AVATAR_SILHOUETTES.includes(silhouette as BotAvatarSilhouette)) return undefined

  // SAFETY: includes() checked the segment against the closed colour list.
  if (!BOT_AVATAR_COLORS.includes(color as BotAvatarColor)) return undefined

  const parsed = Number(seed)

  if (!Number.isInteger(parsed) || parsed < 0) return undefined

  // SAFETY: both segments passed their closed-list checks above.
  return { silhouette: silhouette as BotAvatarSilhouette, color: color as BotAvatarColor, seed: parsed }
}

export function formatBotAvatarSpec(spec: BotAvatarSpec) {
  return `${spec.silhouette}:${spec.color}:${spec.seed}`
}

function hash(value: string) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c64e6d

  for (let index = 0; index < value.length; index++) {
    const char = value.charCodeAt(index)
    h1 = Math.imul(h1 ^ char, 2654435761)
    h2 = Math.imul(h2 ^ char, 1597334677)
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)

  return (h2 >>> 0) * 4294967296 + (h1 >>> 0)
}

/** The deterministic avatar for a bot with no custom spec: the same bot always renders the same face. */
export function defaultBotAvatarSpec(botID: string): BotAvatarSpec {
  const seed = hash(botID)

  return {
    silhouette: BOT_AVATAR_SILHOUETTES[seed % BOT_AVATAR_SILHOUETTES.length]!,
    color: BOT_AVATAR_COLORS[Math.floor(seed / BOT_AVATAR_SILHOUETTES.length) % BOT_AVATAR_COLORS.length]!,
    seed: seed % 100000,
  }
}

export function resolveBotAvatarSpec(botID: string, avatar?: string): BotAvatarSpec {
  return parseBotAvatarSpec(avatar) ?? defaultBotAvatarSpec(botID)
}

export function randomBotAvatarSpec(): BotAvatarSpec {
  const seed = Math.floor(Math.random() * 100000)

  return {
    silhouette: BOT_AVATAR_SILHOUETTES[Math.floor(Math.random() * BOT_AVATAR_SILHOUETTES.length)]!,
    color: BOT_AVATAR_COLORS[Math.floor(Math.random() * BOT_AVATAR_COLORS.length)]!,
    seed,
  }
}

function mulberry32(seed: number) {
  let state = seed >>> 0

  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)

    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export interface BotAvatarEyes {
  readonly left: { readonly x: number; readonly y: number; readonly rx: number; readonly ry: number }
  readonly right: { readonly x: number; readonly y: number; readonly rx: number; readonly ry: number }
  readonly shine: { readonly x: number; readonly y: number }
}

/** Eye placement derived from the spec seed, so each face is stable for its seed. */
export function botAvatarEyes(seed: number): BotAvatarEyes {
  const random = mulberry32(seed + 1)
  const centerY = 21 + random() * 5
  const spread = 6.5 + random() * 2
  const rx = 2.1 + random() * 0.9
  const ry = rx * (1.25 + random() * 0.35)

  return {
    left: { x: 24 - spread, y: centerY, rx, ry },
    right: { x: 24 + spread, y: centerY, rx, ry },
    shine: { x: 15 + random() * 4, y: 11 + random() * 4 },
  }
}
