import { describe, expect, test } from "bun:test"
import { ServerConnection } from "@/runtime/server/registry"
import { botPreview, filterBots, sortBots } from "./format"
import type { BotEntry } from "./source"

// SAFETY: the roster helpers under test read only bot fields; ctx is never touched.
const stubCtx = {} as BotEntry["ctx"]

function entry(name: string, overrides: Partial<BotEntry["bot"]> = {}): BotEntry {
  return {
    server: ServerConnection.Key.make("srv"),
    ctx: stubCtx,
    key: `srv\0${name}`,
    bot: {
      id: `bot_${name}`,
      name,
      toolPreset: "standard",
      tools: [],
      permissions: [],
      workspace: "/tmp/bot",
      primary: false,
      sessionID: "ses_1",
      delegationDepth: 0,
      status: "active",
      time: { created: 0, updated: 0 },
      running: false,
      ...overrides,
    },
  }
}

describe("bot roster helpers", () => {
  test("sorts by recent activity, primary wins ties", () => {
    const sorted = sortBots([
      entry("old", { lastActivityAt: 10 }),
      entry("new", { lastActivityAt: 30 }),
      entry("mid", { lastActivityAt: 20 }),
      entry("chief", { lastActivityAt: 30, primary: true }),
    ])

    expect(sorted.map((item) => item.bot.name)).toEqual(["chief", "new", "mid", "old"])
  })

  test("filters by name, description, and preview", () => {
    const entries = [
      entry("Chief", { description: "Leads the team" }),
      entry("Research", { lastPreview: "Summarised the report" }),
      entry("Ops", {}),
    ]

    expect(filterBots(entries, "lead").map((item) => item.bot.name)).toEqual(["Chief"])
    expect(filterBots(entries, "report").map((item) => item.bot.name)).toEqual(["Research"])
    expect(filterBots(entries, "  ")).toHaveLength(3)
    expect(filterBots(entries, "zzz")).toHaveLength(0)
  })

  test("preview falls back to the bot description", () => {
    expect(botPreview(entry("Chief", { description: "Leads" }))).toBe("Leads")
    expect(botPreview(entry("Chief", { description: "Leads", lastPreview: "Hi" }))).toBe("Hi")
    expect(botPreview(entry("Chief", {}))).toBeUndefined()
  })
})
