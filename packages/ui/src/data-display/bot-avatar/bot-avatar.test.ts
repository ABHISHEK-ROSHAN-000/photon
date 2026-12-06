import { describe, expect, test } from "bun:test"
import {
  botAvatarEyes,
  defaultBotAvatarSpec,
  formatBotAvatarSpec,
  parseBotAvatarSpec,
  randomBotAvatarSpec,
  resolveBotAvatarSpec,
} from "./bot-avatar.js"

describe("bot avatar specs", () => {
  test("default spec is deterministic per bot and varies across bots", () => {
    expect(defaultBotAvatarSpec("bot_a")).toEqual(defaultBotAvatarSpec("bot_a"))

    const specs = new Set(
      ["bot_a", "bot_b", "bot_c", "bot_d", "bot_e", "bot_f"].map((id) => formatBotAvatarSpec(defaultBotAvatarSpec(id))),
    )

    expect(specs.size).toBeGreaterThan(1)
  })

  test("stored spec wins over the default; malformed specs fall back", () => {
    expect(resolveBotAvatarSpec("bot_a", "droplet:teal:42")).toEqual({ silhouette: "droplet", color: "teal", seed: 42 })
    expect(resolveBotAvatarSpec("bot_a", "nonsense")).toEqual(defaultBotAvatarSpec("bot_a"))
    expect(parseBotAvatarSpec("circle:violet:-1")).toBeUndefined()
    expect(parseBotAvatarSpec("circle:violet:1:extra")).toBeUndefined()
    expect(parseBotAvatarSpec(undefined)).toBeUndefined()
  })

  test("format and parse round-trip; random specs are valid", () => {
    const spec = { silhouette: "bean" as const, color: "pink" as const, seed: 7 }
    expect(parseBotAvatarSpec(formatBotAvatarSpec(spec))).toEqual(spec)

    for (let index = 0; index < 20; index++)
      expect(parseBotAvatarSpec(formatBotAvatarSpec(randomBotAvatarSpec()))).toBeDefined()
  })

  test("eyes are deterministic per seed", () => {
    expect(botAvatarEyes(42)).toEqual(botAvatarEyes(42))
    expect(botAvatarEyes(42)).not.toEqual(botAvatarEyes(43))
  })
})
