import { afterEach, describe, expect, setSystemTime, test } from "bun:test"
import { dict } from "@/runtime/i18n/en"
import { ServerConnection } from "@/runtime/server/registry"
import { botActivityTime, botPreview, filterBots, sortBots } from "./format"
import type { BotEntry } from "./source"

// SAFETY: the roster helpers under test read only bot fields; ctx is never touched.
const stubCtx = {} as BotEntry["ctx"]

// SAFETY: botActivityTime reads only the language's intl() and t().
const language = {
  intl: () => "en-US",
  t: (key: keyof typeof dict, params: Record<string, string | number> = {}) =>
    dict[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name])),
} as Parameters<typeof botActivityTime>[1]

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

  test("preview strips markdown formatting", () => {
    expect(botPreview(entry("Chief", { lastPreview: "✅ **Test routine succeeded**" }))).toBe(
      "✅ Test routine succeeded",
    )
    expect(botPreview(entry("Chief", { lastPreview: "Ran `daily` [the routine](https://example.com)" }))).toBe(
      "Ran daily the routine",
    )
    expect(botPreview(entry("Chief", { lastPreview: "A *quick* _check_ ~~done~~" }))).toBe("A quick check done")
  })

  afterEach(() => setSystemTime())

  test("activity time is relative for five minutes, then clock time, weekday, and date", () => {
    const now = new Date(2026, 0, 15, 19, 34).getTime()

    setSystemTime(now)
    expect(botActivityTime(now - 30_000, language)).toBe("Just now")
    expect(botActivityTime(now - 5 * 60_000, language)).toBe("5m ago")
    expect(botActivityTime(now - 6 * 60_000, language)).toBe("7:28 PM")
    expect(botActivityTime(new Date(2026, 0, 14, 9, 5).getTime(), language)).toBe("Yesterday")
    expect(botActivityTime(new Date(2026, 0, 13, 9, 5).getTime(), language)).toBe("Tue")
    expect(botActivityTime(new Date(2025, 11, 25, 9, 5).getTime(), language)).toBe("Dec 25, 2025")
  })
})
