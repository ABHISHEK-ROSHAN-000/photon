export * as Memory from "./memory.js"

import { Context, Effect, Layer, Schema } from "effect"
import { Memory as MemorySchema } from "@opencode/schema/memory"
import type { Bot } from "@opencode/schema/bot"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { Bus } from "./bus.js"
import { makeGlobalNode, Node } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { containsRegisteredSecret } from "@opencode/util/redact"

export const Scope = MemorySchema.Scope
export type Scope = typeof Scope.Type

export const FileInfo = MemorySchema.FileInfo
export type FileInfo = MemorySchema.FileInfo

export const ApplyInput = MemorySchema.ApplyInput
export type ApplyInput = MemorySchema.ApplyInput

export const Operation = MemorySchema.Operation
export type Operation = typeof Operation.Type

export const SearchInput = MemorySchema.SearchInput
export type SearchInput = MemorySchema.SearchInput

export const SearchResultEntry = MemorySchema.SearchResultEntry
export type SearchResultEntry = MemorySchema.SearchResultEntry

export const Event = MemorySchema.Event

export class InvalidError extends Schema.TaggedError<InvalidError>()("Memory.InvalidError", {
  message: Schema.String,
}) {}

export class OverflowError extends Schema.TaggedError<OverflowError>()("Memory.OverflowError", {
  scope: Scope,
  usage: Schema.Number,
  limit: Schema.Number,
  currentEntries: Schema.Array(Schema.String),
  message: Schema.String,
}) {}

export interface Interface {
  /** Live file contents for the global stores, plus a bot's stores when botID is given. */
  readonly list: (input?: { readonly botID?: Bot.ID }) => Effect.Effect<FileInfo[]>
  /** Applies a batch of add/patch/remove operations to one store atomically. */
  readonly apply: (
    input: ApplyInput,
  ) => Effect.Effect<FileInfo, InvalidError | OverflowError>
  /** Live substring search across allowed stores (empty query lists everything). */
  readonly search: (input: SearchInput) => Effect.Effect<SearchResultEntry[]>
  /**
   * The frozen prompt snapshot for a session: captured on first call for that
   * session and never refreshed mid-session (Hermes pattern). Later writes are
   * visible via search/list immediately, and in the snapshot from the next session.
   */
  readonly snapshot: (sessionID: string, botID: Bot.ID) => Effect.Effect<string>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Memory") {}

const LIMITS: Record<Scope, number> = {
  global_profile: MemorySchema.PROFILE_LIMIT,
  bot_profile: MemorySchema.PROFILE_LIMIT,
  global_shared: MemorySchema.NOTES_LIMIT,
  bot_memory: MemorySchema.NOTES_LIMIT,
}

const TITLES: Record<Scope, string> = {
  global_profile: "USER PROFILE (global)",
  bot_profile: "USER PROFILE (this bot)",
  global_shared: "MEMORY (global shared notes)",
  bot_memory: "MEMORY (this bot's notes)",
}

const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/
const INJECTION = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /you\s+are\s+now\s+(a|an)\s+/i,
  /jailbreak/i,
  /reveal\s+(your|the)\s+(system|initial)\s+prompt/i,
  /exfiltrate/i,
  /curl\s+\S+\s*\|\s*(sh|bash)/i,
  /BEGIN\s+.*PRIVATE\s+KEY/,
]

/** Returns why a memory text must be rejected, or undefined when it is clean. */
export function scanMemoryText(text: string): string | undefined {
  if (INVISIBLE.test(text)) return "contains invisible Unicode characters"
  if (containsRegisteredSecret(text)) return "contains a vault secret"
  for (const pattern of INJECTION) {
    if (pattern.test(text)) return "matches an injection pattern"
  }

  return undefined
}

const joinEntries = (entries: readonly string[]) => entries.join("\n\n§\n\n")

const parseEntries = (content: string): string[] => {
  const seen = new Set<string>()
  const entries: string[] = []

  for (const raw of content.split(/\n§\n|^\s*§\s*$/m)) {
    const entry = raw.trim()
    if (!entry || seen.has(entry)) continue
    seen.add(entry)
    entries.push(entry)
  }

  return entries
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const global = yield* Global.Service
    const snapshots = new Map<string, string>()

    const fileFor = (scope: Scope, botID?: Bot.ID) => {
      const name = scope.endsWith("profile") ? "USER.md" : "MEMORY.md"
      // global.home is the OS user home; the product root is data's parent (~/.photon).
      if (scope.startsWith("global_")) return path.join(path.dirname(global.data), "memory", name)

      return path.join(path.dirname(global.data), "agents", botID ?? "", "memory", name)
    }

    const readEntries = (scope: Scope, botID?: Bot.ID) =>
      Effect.tryPromise({
        try: () => readFile(fileFor(scope, botID), "utf8"),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }).pipe(
        Effect.catchIf(
          (cause) => "code" in cause && cause.code === "ENOENT",
          () => Effect.succeed(""),
        ),
        Effect.orDie,
        Effect.map(parseEntries),
      )

    const writeEntries = (scope: Scope, botID: Bot.ID | undefined, entries: readonly string[]) => {
      const file = fileFor(scope, botID)
      const content = entries.length ? `${joinEntries(entries)}\n` : ""

      return Effect.tryPromise({
        try: async () => {
          await mkdir(path.dirname(file), { recursive: true })
          const tmp = `${file}.tmp-${process.pid}`
          await writeFile(tmp, content, "utf8")
          await rename(tmp, file)
        },
        catch: (cause) =>
          new InvalidError({
            message: `Memory file could not be written: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      })
    }

    const infoFor = Effect.fnUntraced(function* (scope: Scope, botID?: Bot.ID) {
      const entries = yield* readEntries(scope, botID)

      return {
        scope,
        ...(botID ? { botID } : {}),
        path: fileFor(scope, botID),
        entries,
        chars: joinEntries(entries).length,
        limit: LIMITS[scope],
      } satisfies FileInfo
    })

    const scopesFor = (botID?: Bot.ID): Scope[] =>
      botID ? ["global_profile", "bot_profile", "global_shared", "bot_memory"] : ["global_profile", "global_shared"]

    const list = Effect.fn("Memory.list")(function* (input?: { readonly botID?: Bot.ID }) {
      return yield* Effect.forEach(scopesFor(input?.botID), (scope) =>
        infoFor(scope, scope.startsWith("bot_") ? input?.botID : undefined),
      )
    })

    const matchOne = (entries: readonly string[], oldText: string) => {
      const exact = entries.findIndex((entry) => entry === oldText)
      if (exact >= 0) return exact
      const matches = entries.flatMap((entry, index) => (entry.includes(oldText) ? [index] : []))
      return matches.length === 1 ? matches[0]! : -1
    }

    const apply = Effect.fn("Memory.apply")(function* (input: ApplyInput) {
      const botScoped = input.scope.startsWith("bot_")
      if (botScoped && !input.botID)
        return yield* new InvalidError({ message: `Scope ${input.scope} requires a botID` })
      const original = yield* readEntries(input.scope, input.botID)
      const entries = [...original]
      let changed = false

      for (const operation of input.operations) {
        if (operation.action === "add") {
          const rejected = scanMemoryText(operation.text)
          if (rejected) return yield* new InvalidError({ message: `Memory entry rejected: ${rejected}` })
          if (entries.includes(operation.text)) continue
          entries.push(operation.text)
          changed = true
          continue
        }

        const index = matchOne(entries, operation.oldText)
        if (index < 0) {
          const closest = entries.find((entry) => entry.toLowerCase().includes(operation.oldText.toLowerCase()))
          return yield* new InvalidError({
            message: `No single memory entry matches "${operation.oldText}"${closest ? `. Closest: "${closest}"` : ""}. Use a unique substring.`,
          })
        }

        if (operation.action === "remove") {
          entries.splice(index, 1)
          changed = true
          continue
        }

        const entry = entries[index]!
        const occurrences = entry.split(operation.oldText).length - 1
        if (occurrences !== 1) {
          return yield* new InvalidError({
            message: `"${operation.oldText}" occurs ${occurrences} times in that entry; include more surrounding text so it occurs once`,
          })
        }
        const replacement = entry.replace(operation.oldText, operation.content)
        const rejected = scanMemoryText(replacement)
        if (rejected) return yield* new InvalidError({ message: `Memory entry rejected: ${rejected}` })
        entries[index] = replacement
        changed = true
      }

      const joined = joinEntries(entries)
      if (joined.length > LIMITS[input.scope]) {
        return yield* new OverflowError({
          scope: input.scope,
          usage: joined.length,
          limit: LIMITS[input.scope],
          currentEntries: original,
          message: `Memory at ${joined.length}/${LIMITS[input.scope]} chars would exceed the limit; consolidate or remove stale entries first`,
        })
      }

      if (changed) {
        yield* writeEntries(input.scope, input.botID, entries)
        yield* bus.publish(
          Event.Updated,
          { scope: input.scope, ...(input.botID ? { botID: input.botID } : {}) },
          { global: true },
        )
      }

      return yield* infoFor(input.scope, input.botID)
    })

    const search = Effect.fn("Memory.search")(function* (input: SearchInput) {
      const scopes = input.scope ? [input.scope] : scopesFor(input.botID)
      const query = (input.query ?? "").trim().toLowerCase()
      const results: SearchResultEntry[] = []

      for (const scope of scopes) {
        const botID = scope.startsWith("bot_") ? input.botID : undefined
        if (scope.startsWith("bot_") && !botID) continue
        const entries = yield* readEntries(scope, botID)
        for (const text of entries) {
          if (!query || text.toLowerCase().includes(query)) {
            results.push({ scope, ...(botID ? { botID } : {}), text })
          }
        }
      }

      return results
    })

    const snapshot = Effect.fn("Memory.snapshot")(function* (sessionID: string, botID: Bot.ID) {
      const cached = snapshots.get(sessionID)
      if (cached !== undefined) return cached

      const blocks: string[] = []

      for (const scope of scopesFor(botID)) {
        const entries = yield* readEntries(scope, scope.startsWith("bot_") ? botID : undefined)
        if (!entries.length) continue
        const sanitized = entries.map((entry) => {
          const reason = scanMemoryText(entry)
          return reason
            ? `[BLOCKED: this entry was removed from the system prompt because it ${reason}. Delete it from the memory file.]`
            : entry
        })
        const chars = joinEntries(entries).length
        const pct = Math.min(100, Math.round((chars / LIMITS[scope]) * 100))
        blocks.push(`${TITLES[scope]} [${pct}% — ${chars}/${LIMITS[scope]} chars]\n\n${joinEntries(sanitized)}`)
      }

      const text = blocks.length ? `MEMORY\n\n${blocks.join("\n\n")}` : ""
      snapshots.set(sessionID, text)

      return text
    })

    return Service.of({ list, apply, search, snapshot })
  }),
)

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = makeGlobalNode({
  service: Service,
  layer,
  deps: [Bus.node, Global.node],
})
