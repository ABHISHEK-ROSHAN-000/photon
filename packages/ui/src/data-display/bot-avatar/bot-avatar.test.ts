/* oxlint-disable anti-slop/no-shape-in-symbol-names -- body shape is the persisted avatar customization domain */

import { describe, expect, test } from "bun:test"
import {
  BLOUB_AVATAR_PREFIX,
  botAvatarEyes,
  defaultBotAvatarSpec,
  formatBloubAvatarConfig,
  formatBotAvatarSpec,
  parseBloubAvatarConfig,
  parseBotAvatarSpec,
  randomBotAvatarSpec,
  resolveBotAvatarSpec,
} from "./bot-avatar.js"
import { BotEngine } from "./bloub/engine.js"
import { RAYON } from "./bloub/repere.js"
import { SHAPE_BY_ID } from "./bloub/skins.js"
import { radiusAtAngle } from "./bloub/shape.js"
import { SEQUENCE, STATES, type StateId } from "./bloub/states.js"

const VIDEO_SILHOUETTES: readonly (readonly [StateId, number, number, number, number])[] = [
  ["idle", 0.5, 2.0, 2.0, 0.05],
  ["egg", 0.9, 1.653, 2.0, 0.06],
  ["hexagon", 0.9, 1.82, 2.01, 0.07],
  ["exclaim", 0.9, 0.263, 0.842, 0.03],
  ["alert", 0.8, 0.421, 0.753, 0.04],
  ["sleep", 0.6, 0.317, 0.317, 0.03],
  ["comet", 1.0, 0.258, 0.258, 0.03],
]

function anchors(path: string) {
  const points: Array<[number, number]> = []
  const head = /^M(-?[\d.]+) (-?[\d.]+)/.exec(path)

  if (head?.[1] && head[2]) points.push([Number(head[1]), Number(head[2])])

  for (const segment of path.matchAll(/C[-\d. ]+? (-?[\d.]+) (-?[\d.]+)(?=C|Z)/g)) {
    if (!segment[1] || !segment[2]) continue
    points.push([Number(segment[1]), Number(segment[2])])
  }

  return points
}

function footprint(path: string) {
  const points = anchors(path)
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)

  return {
    width: (Math.max(...xs) - Math.min(...xs)) / 100,
    height: (Math.max(...ys) - Math.min(...ys)) / 100,
  }
}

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

  test("legacy specs migrate into the versioned Bloub avatar format", () => {
    const legacy = "droplet:teal:42"
    const config = parseBloubAvatarConfig(legacy)!

    expect(config).toMatchObject({ version: 1, shape: "goutte", color: "turquoise", legacy: parseBotAvatarSpec(legacy) })

    const stored = formatBloubAvatarConfig(config)
    expect(stored.startsWith(BLOUB_AVATAR_PREFIX)).toBe(true)
    expect(parseBloubAvatarConfig(stored)).toEqual(config)
  })

  test("Bloub animation samples stay reproducible when time is revisited", () => {
    const engine = new BotEngine(RAYON, "thinking")
    const frame = engine.sample(0.4).bodyPath

    engine.sample(1.2)

    expect(engine.sample(0.4).bodyPath).toBe(frame)
    expect(engine.sample(0.8).bodyPath).not.toBe(frame)
  })

  test("custom avatar shapes affect the idle body", () => {
    const shape = SHAPE_BY_ID.get("goutte")!

    expect(new BotEngine(RAYON, "idle", shape.radii).sample(1).bodyPath).not.toBe(
      new BotEngine(RAYON, "idle").sample(1).bodyPath,
    )
  })

  test("eyes are deterministic per seed", () => {
    expect(botAvatarEyes(42)).toEqual(botAvatarEyes(42))
    expect(botAvatarEyes(42)).not.toEqual(botAvatarEyes(43))
  })

  test("Bloub silhouettes match the video-measured reference frames", () => {
    for (const [state, time, width, height, tolerance] of VIDEO_SILHOUETTES) {
      const frame = new BotEngine(RAYON, state).sample(time)
      const measured = footprint(frame.bodyPath)

      expect(Math.abs(measured.width - width)).toBeLessThan(tolerance)
      expect(Math.abs(measured.height - height)).toBeLessThan(tolerance)
    }
  })

  test("Bloub keeps the source state sequence and viewBox bounds", () => {
    expect(SEQUENCE).toEqual([
      "idle",
      "thinking",
      "wink",
      "wide",
      "alert",
      "notify",
      "exclaim",
      "sleep",
      "egg",
      "hexagon",
      "play",
      "orbit",
      "burst",
      "comet",
    ])

    for (const state of STATES) {
      const engine = new BotEngine(RAYON, state.id)

      for (const time of [0.2, 0.9, 1.8, 3]) {
        for (const [x, y] of anchors(engine.sample(time).bodyPath)) {
          expect(Math.abs(x)).toBeLessThan(158)
          expect(Math.abs(y)).toBeLessThan(158)
        }
      }
    }
  })

  test("Bloub renders reference face, notification, orbit, and burst frames", () => {
    for (const state of ["idle", "wink", "wide", "notify", "egg", "hexagon"] as const) {
      expect(new BotEngine(RAYON, state).sample(0.9).eyes).toHaveLength(2)
    }

    for (const state of ["thinking", "alert", "exclaim", "sleep"] as const) {
      expect(new BotEngine(RAYON, state).sample(0.9).eyes).toHaveLength(0)
    }

    const notification = new BotEngine(RAYON, "notify").sample(1)
    expect(notification.notif).not.toBeNull()
    expect(notification.notch).not.toBeNull()

    if (notification.notif && notification.notch) {
      expect((notification.notch.r - notification.notif.r) / RAYON).toBeCloseTo(0.054, 2)
      expect(Math.hypot(notification.notif.x, notification.notif.y) / RAYON).toBeCloseTo(1.003, 1)
    }

    const orbit = new BotEngine(RAYON, "orbit").sample(1.4)
    expect(orbit.arcs.length).toBeGreaterThan(3)
    expect(orbit.arcs.some((arc) => arc.back.length > 0)).toBe(true)
    expect(orbit.arcs.some((arc) => arc.front.length > 0)).toBe(true)

    const burst = new BotEngine(RAYON, "burst")

    const radius = (time: number) => {
      const dot = burst.sample(time).dots[0]

      return dot ? Math.hypot(dot.x, dot.y) : 0
    }

    expect(radius(0.15)).toBeGreaterThan(radius(0.45))
    expect(radius(0.45)).toBeGreaterThan(0)
  })

  test("custom shapes keep authored body states and stay inside their silhouette", () => {
    const droplet = SHAPE_BY_ID.get("goutte")

    expect(droplet).toBeDefined()

    if (!droplet) return

    for (const state of ["exclaim", "alert", "sleep", "egg", "hexagon"] as const) {
      expect(new BotEngine(RAYON, state, droplet.radii).sample(1).bodyPath).toBe(
        new BotEngine(RAYON, state).sample(1).bodyPath,
      )
    }

    for (const shape of ["nuage", "capsule", "goutte", "triangle", "squircle"] as const) {
      const radii = SHAPE_BY_ID.get(shape)?.radii

      expect(radii).toBeDefined()

      if (!radii) continue

      const frame = new BotEngine(RAYON, "idle", radii).sample(1)
      expect(frame.eyes).toHaveLength(2)

      for (const eye of frame.eyes) {
        const match = /matrix\(([^)]+)\)/.exec(eye.matrix)
        const values = match?.[1]?.split(",").map(Number)

        expect(values).toBeDefined()

        if (!values) continue

        const x = values[4]
        const y = values[5]

        expect(x).toBeDefined()
        expect(y).toBeDefined()

        if (x === undefined || y === undefined) continue

        const border = radiusAtAngle(radii, Math.atan2(y, x)) * RAYON
        expect(Math.hypot(x, y)).toBeLessThan(border)
      }
    }
  })
})
