export * as MemoryTools from "./memory.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { optional } from "@opencode/schema/schema"
import { Bot } from "@opencode/schema/bot"
import { Effect, Schema } from "effect"
import { Memory } from "../../memory.js"
import { Session } from "../../session.js"

const OperationInput = Schema.Union([
  Schema.Struct({ action: Schema.tag("add"), text: Schema.String.check(Schema.isMinLength(1)) }),
  Schema.Struct({
    action: Schema.tag("patch"),
    oldText: Schema.String.check(Schema.isMinLength(1)),
    content: Schema.String.check(Schema.isMinLength(1)),
  }),
  Schema.Struct({ action: Schema.tag("remove"), oldText: Schema.String.check(Schema.isMinLength(1)) }),
])

const Input = Schema.Struct({
  action: Schema.Literals(["add", "patch", "remove", "search"]).annotate({
    description:
      "add/patch/remove edit one store (target required); search finds entries by text across your allowed stores (empty query lists all).",
  }),
  target: Memory.Scope.pipe(optional).annotate({
    description:
      "Which store: global_profile (facts about the user, shared), bot_profile (this bot's profile of the user), global_shared (shared notes), bot_memory (this bot's private notes). Required except for search.",
  }),
  operations: Schema.Array(OperationInput).pipe(optional).annotate({
    description:
      "Optional batch of add/patch/remove operations against the one target, applied together (use to free space and add in one call when memory is full).",
  }),
  text: Schema.String.pipe(optional),
  oldText: Schema.String.pipe(optional),
  content: Schema.String.pipe(optional),
  query: Schema.String.pipe(optional),
})

const Output = Schema.Struct({
  message: Schema.String,
  entries: Schema.Array(
    Schema.Struct({
      scope: Memory.Scope,
      text: Schema.String,
    }),
  ),
})

export const Plugin = {
  id: "opencode.tool.memory",
  effect: Effect.fn("MemoryTools.Plugin")(function* (ctx: Context) {
    const memory = yield* Memory.Service
    const sessions = yield* Session.Service

    yield* ctx.tool.transform((editor) => {
      editor.add({
        name: "memory",
        description:
          "Your persistent memory across sessions, stored as small curated files. Actions: add (new entry), patch (replace a unique substring inside one entry), remove (delete an entry by unique substring), search (find entries by text; empty query lists all). Every edit needs a target scope. Your memory snapshot in the prompt is frozen at session start — writes land on disk immediately and appear there next session, while search always reads live state. Stores are size-capped: when full, consolidate with a batch that removes or shortens stale entries. Saves are free and private: bot scopes always resolve to the calling bot, never another bot's.",
        input: Input,
        output: Output,
        options: { codemode: true },
        execute: (input, context) =>
          Effect.gen(function* () {
            const session = yield* sessions.get(context.sessionID)
            const botIDRaw = session.metadata?.botID
            const botID = typeof botIDRaw === "string" && botIDRaw.startsWith("bot_") ? Bot.ID.make(botIDRaw) : undefined

            if (input.action === "search") {
              if (input.target?.startsWith("bot_") && !botID) {
                return yield* new ToolFailure({ message: "Bot memory scopes are only available inside a bot conversation" })
              }
              const found = yield* memory.search({ scope: input.target, botID, query: input.query })
              return {
                output: {
                  message: `${found.length} matching entr${found.length === 1 ? "y" : "ies"}`,
                  entries: found.map((entry) => ({ scope: entry.scope, text: entry.text })),
                },
                content: found.length
                  ? found.map((entry) => `[${entry.scope}] ${entry.text}`).join("\n")
                  : "No matching memories.",
              }
            }

            if (!input.target) {
              return yield* new ToolFailure({ message: `${input.action} requires target (one of the scopes)` })
            }
            if (input.target.startsWith("bot_") && !botID) {
              return yield* new ToolFailure({ message: "Bot memory scopes are only available inside a bot conversation" })
            }

            const operations =
              input.operations ??
              (input.action === "add" && input.text
                ? [{ action: "add" as const, text: input.text }]
                : input.action === "patch" && input.oldText && input.content
                  ? [{ action: "patch" as const, oldText: input.oldText, content: input.content }]
                  : input.action === "remove" && input.oldText
                    ? [{ action: "remove" as const, oldText: input.oldText }]
                    : undefined)
            if (!operations?.length) {
              return yield* new ToolFailure({
                message: `${input.action} requires ${input.action === "add" ? "text" : input.action === "patch" ? "oldText and content" : "oldText"} (or an operations batch)`,
              })
            }

            const info = yield* memory
              .apply({ scope: input.target, botID, operations })
              .pipe(
                Effect.catchTag("Memory.OverflowError", (error) =>
                  Effect.fail(
                    new ToolFailure({
                      message: `${error.message}. Current entries:\n${error.currentEntries.map((entry) => `- ${entry}`).join("\n")}`,
                    }),
                  ),
                ),
                Effect.catchTag("Memory.InvalidError", (error) => Effect.fail(new ToolFailure({ message: error.message }))),
              )

            return {
              output: {
                message: `Memory updated (${info.scope}, ${info.chars}/${info.limit} chars)`,
                entries: info.entries.map((text) => ({ scope: info.scope, text })),
              },
              content: `Memory updated (${info.scope}, ${info.chars}/${info.limit} chars):\n${info.entries.map((entry) => `- ${entry}`).join("\n")}`,
            }
          }).pipe(
            Effect.mapError((error) =>
              error instanceof ToolFailure
                ? error
                : new ToolFailure({ message: error instanceof Error ? error.message : String(error) }),
            ),
          ),
      })
    })
  }),
}
