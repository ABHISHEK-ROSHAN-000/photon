import type { BotEntry } from "./source"

/** Most recently active first; the primary bot wins ties so Launch lands somewhere familiar. */
export function sortBots(entries: BotEntry[]): BotEntry[] {
  return [...entries].sort((a, b) => {
    const activity = (b.bot.lastActivityAt ?? 0) - (a.bot.lastActivityAt ?? 0)

    if (activity !== 0) return activity

    if (a.bot.primary !== b.bot.primary) return a.bot.primary ? -1 : 1

    return a.bot.name.localeCompare(b.bot.name)
  })
}

export function filterBots(entries: BotEntry[], query: string): BotEntry[] {
  const needle = query.trim().toLowerCase()

  if (!needle) return entries

  return entries.filter(
    (entry) =>
      entry.bot.name.toLowerCase().includes(needle) ||
      (entry.bot.description?.toLowerCase().includes(needle) ?? false) ||
      (entry.bot.lastPreview?.toLowerCase().includes(needle) ?? false),
  )
}

/** The preview line for a roster tile: last message first, then the bot's own description. */
export function botPreview(entry: BotEntry): string | undefined {
  return entry.bot.lastPreview ?? entry.bot.description
}
