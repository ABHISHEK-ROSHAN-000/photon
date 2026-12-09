import type { useLanguage } from "@/runtime/i18n/language"
import type { BotEntry } from "./source"

type Language = ReturnType<typeof useLanguage>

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
  const text = entry.bot.lastPreview ?? entry.bot.description

  if (!text) return undefined

  return plainPreview(text)
}

// Roster tiles show one plain line: drop markdown formatting, keep the words and emoji.
function plainPreview(text: string) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=$|\s|[.,!?;:])/g, "$1$2")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** Roster timestamp: "Just now"/"5m ago" while fresh, then clock time, weekday, then date. */
export function botActivityTime(at: number, language: Language) {
  const now = Date.now()
  const diff = now - at

  if (diff < 60_000) return language.t("common.time.justNow")

  const minutes = Math.floor(diff / 60_000)

  if (minutes <= 5) return language.t("common.time.minutesAgo.short", { count: minutes })

  const date = new Date(at)
  const today = new Date(now)
  const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const days = Math.round((startOfDay(today) - startOfDay(date)) / 86_400_000)

  if (days <= 0) return new Intl.DateTimeFormat(language.intl(), { hour: "numeric", minute: "2-digit" }).format(date)

  if (days === 1) return language.t("home.sessions.group.yesterday")

  if (days < 7) return new Intl.DateTimeFormat(language.intl(), { weekday: "short" }).format(date)

  return new Intl.DateTimeFormat(language.intl(), {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  }).format(date)
}
