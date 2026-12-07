export * as Memory from "./memory.js"

import { Schema } from "effect"
import { Bot } from "./bot.js"
import { ephemeral, inventory } from "./event.js"
import { NonNegativeInt, optional } from "./schema.js"

/**
 * Memory scopes, Hermes-style: two stores (user profile, agent notes) at two
 * levels (global, per-bot). `global_profile`/`bot_profile` are USER.md stores;
 * `global_shared`/`bot_memory` are MEMORY.md stores.
 */
export const Scope = Schema.Literals(["global_profile", "bot_profile", "global_shared", "bot_memory"]).annotate({
  identifier: "Memory.Scope",
})
export type Scope = typeof Scope.Type

/** Character limits per store, matching Hermes: profile stores are tighter than notes stores. */
export const PROFILE_LIMIT = 1375
export const NOTES_LIMIT = 2200

const Updated = ephemeral({ type: "memory.updated", schema: { scope: Scope, botID: Bot.ID.pipe(optional) } })

export const Event = {
  Updated,
  Definitions: inventory(Updated),
}

/** One memory file's live contents (never sanitized — blocked entries stay visible here). */
export const FileInfo = Schema.Struct({
  scope: Scope,
  botID: Bot.ID.pipe(optional),
  path: Schema.String,
  entries: Schema.Array(Schema.String),
  chars: NonNegativeInt,
  limit: NonNegativeInt,
}).annotate({ identifier: "Memory.FileInfo" })
export interface FileInfo extends Schema.Schema.Type<typeof FileInfo> {}

export const Operation = Schema.Union([
  Schema.Struct({ action: Schema.tag("add"), text: Schema.String.check(Schema.isMinLength(1)) }),
  Schema.Struct({
    action: Schema.tag("patch"),
    oldText: Schema.String.check(Schema.isMinLength(1)),
    content: Schema.String.check(Schema.isMinLength(1)),
  }),
  Schema.Struct({ action: Schema.tag("remove"), oldText: Schema.String.check(Schema.isMinLength(1)) }),
]).annotate({ identifier: "Memory.Operation" })
export type Operation = typeof Operation.Type

export const ApplyInput = Schema.Struct({
  scope: Scope,
  botID: Bot.ID.pipe(optional),
  operations: Schema.Array(Operation).check(Schema.isMinLength(1)),
}).annotate({ identifier: "Memory.ApplyInput" })
export interface ApplyInput extends Schema.Schema.Type<typeof ApplyInput> {}

export const SearchInput = Schema.Struct({
  scope: Scope.pipe(optional),
  botID: Bot.ID.pipe(optional),
  query: Schema.String.pipe(optional),
}).annotate({ identifier: "Memory.SearchInput" })
export interface SearchInput extends Schema.Schema.Type<typeof SearchInput> {}

export const SearchResultEntry = Schema.Struct({
  scope: Scope,
  botID: Bot.ID.pipe(optional),
  text: Schema.String,
}).annotate({ identifier: "Memory.SearchResultEntry" })
export interface SearchResultEntry extends Schema.Schema.Type<typeof SearchResultEntry> {}
