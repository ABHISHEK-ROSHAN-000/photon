export * as Bot from "./bot.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { ascending } from "./identifier.js"
import { Model } from "./model.js"
import { Permission } from "./permission.js"
import { AbsolutePath, DateTimeUtcFromMillis, NonNegativeInt, optional, statics } from "./schema.js"
import { SessionID } from "./session-id.js"
import { ID as MessageID } from "./session-message.js"

export const ID = Schema.String.check(Schema.isStartingWith("bot_")).pipe(
  Schema.brand("Bot.ID"),
  Schema.annotate({ identifier: "Bot.ID" }),
  statics((schema) => ({
    create: () => schema.make("bot_" + ascending()),
  })),
)
export type ID = typeof ID.Type

/** Tool access presets. `reader` bots physically lack write/send tools; `custom` uses the explicit `tools` allowlist. */
export const ToolPreset = Schema.Literals(["reader", "standard", "custom"]).annotate({ identifier: "Bot.ToolPreset" })
export type ToolPreset = typeof ToolPreset.Type

export const Status = Schema.Literals(["active", "paused"]).annotate({ identifier: "Bot.Status" })
export type Status = typeof Status.Type

/** Delegation child sessions are unattended (asks denied), like routine run sessions. */
export const isDelegateSession = (sessionID: string) => sessionID.startsWith("ses_del_")

export const DelegationStatus = Schema.Literals(["running", "completed", "error", "cancelled"]).annotate({
  identifier: "Bot.DelegationStatus",
})
export type DelegationStatus = typeof DelegationStatus.Type

/** One bot-to-bot delegation, persisted when the job starts and settled when its child session idles. */
export const Delegation = Schema.Struct({
  id: SessionID.annotate({ description: "Delegation id; also the hidden child session id." }),
  fromBotID: ID,
  toBotID: ID,
  description: Schema.String.annotate({ description: "Short label for the delegated task." }),
  prompt: Schema.String.annotate({ description: "Full task text given to the target bot." }),
  status: DelegationStatus,
  output: Schema.String.pipe(optional).annotate({ description: "Result text when completed." }),
  error: Schema.String.pipe(optional),
  time: Schema.Struct({
    created: DateTimeUtcFromMillis,
    updated: DateTimeUtcFromMillis,
    completed: DateTimeUtcFromMillis.pipe(optional),
  }),
}).annotate({ identifier: "Bot.Delegation" })
export interface Delegation extends Schema.Schema.Type<typeof Delegation> {}

const Created = ephemeral({ type: "bot.created", schema: { botID: ID } })
const Updated = ephemeral({ type: "bot.updated", schema: { botID: ID } })
const Removed = ephemeral({ type: "bot.removed", schema: { botID: ID } })
const PrimaryChanged = ephemeral({ type: "bot.primary.changed", schema: { botID: ID } })

export const Info = Schema.Struct({
  id: ID,
  name: Schema.String.check(Schema.isMinLength(1)).annotate({ description: "Display name shown in the roster." }),
  avatar: Schema.String.pipe(optional).annotate({ description: "Avatar identifier or emoji shown in the roster." }),
  description: Schema.String.pipe(optional).annotate({ description: "One-line summary of what this bot is for." }),
  persona: Schema.String.pipe(optional).annotate({ description: "Persona/system instructions for this bot." }),
  model: Model.Ref.pipe(optional).annotate({ description: "Model this bot uses by default." }),
  toolPreset: ToolPreset.annotate({ description: "Tool access preset for this bot." }),
  tools: Schema.Array(Schema.String).annotate({
    description:
      "Explicit tool allowlist (effective tool names). Empty means unrestricted for the standard preset; the reader preset ignores this and always uses the read-only set.",
  }),
  permissions: Permission.Ruleset.annotate({ description: "Permission rules layered over the agent defaults." }),
  workspace: AbsolutePath.annotate({ description: "The bot's own workspace directory under the Photon home." }),
  primary: Schema.Boolean.annotate({ description: "Whether this is the single primary (default) bot." }),
  sessionID: SessionID.annotate({ description: "The bot's one pinned conversation session." }),
  delegationDepth: NonNegativeInt.annotate({ description: "How many delegation hops this bot may be below the primary." }),
  status: Status.annotate({ description: "Whether the bot accepts new work." }),
  time: Schema.Struct({ created: DateTimeUtcFromMillis, updated: DateTimeUtcFromMillis }),
}).annotate({ identifier: "Bot.Info" })
export interface Info extends Schema.Schema.Type<typeof Info> {}

/** A bot plus derived roster display data: last conversation activity, running state, and a preview snippet. */
export const RosterEntry = Schema.Struct({
  ...Info.fields,
  lastActivityAt: DateTimeUtcFromMillis.pipe(optional),
  lastPreview: Schema.String.pipe(optional),
  running: Schema.Boolean,
}).annotate({ identifier: "Bot.RosterEntry" })
export interface RosterEntry extends Schema.Schema.Type<typeof RosterEntry> {}

export const CreateInput = Schema.Struct({
  id: ID.pipe(optional),
  name: Schema.String.check(Schema.isMinLength(1)).annotate({ description: "Display name for the new bot." }),
  avatar: Schema.String.pipe(optional),
  description: Schema.String.pipe(optional),
  persona: Schema.String.pipe(optional).annotate({ description: "Persona/system instructions for the bot." }),
  model: Model.Ref.pipe(optional),
  toolPreset: ToolPreset.pipe(optional).annotate({ description: "Tool access preset. Defaults to standard." }),
  tools: Schema.Array(Schema.String).pipe(optional).annotate({
    description: "Explicit tool allowlist (effective tool names). Required to have effect with the custom preset.",
  }),
  permissions: Permission.Ruleset.pipe(optional),
  delegationDepth: NonNegativeInt.pipe(optional),
  primary: Schema.Boolean.pipe(optional).annotate({
    description: "Make this bot the primary bot. The first bot created becomes primary by default.",
  }),
}).annotate({ identifier: "Bot.CreateInput" })
export interface CreateInput extends Schema.Schema.Type<typeof CreateInput> {}

export const UpdateInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1)).pipe(optional),
  avatar: Schema.String.pipe(optional),
  description: Schema.String.pipe(optional),
  persona: Schema.String.pipe(optional),
  model: Model.Ref.pipe(optional),
  toolPreset: ToolPreset.pipe(optional),
  tools: Schema.Array(Schema.String).pipe(optional),
  permissions: Permission.Ruleset.pipe(optional),
  delegationDepth: NonNegativeInt.pipe(optional),
  status: Status.pipe(optional),
}).annotate({ identifier: "Bot.UpdateInput" })
export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}

export const ResetInput = Schema.Struct({
  purge: Schema.Boolean.pipe(optional).annotate({
    description: "Delete the current conversation instead of archiving it. Earlier Bot history is retained.",
  }),
}).annotate({ identifier: "Bot.ResetInput" })
export interface ResetInput extends Schema.Schema.Type<typeof ResetInput> {}

export const PromptInput = Schema.Struct({
  id: MessageID.pipe(optional).annotate({ description: "Client-generated message ID for idempotent admission." }),
  text: Schema.String.check(Schema.isMinLength(1)),
}).annotate({ identifier: "Bot.PromptInput" })
export interface PromptInput extends Schema.Schema.Type<typeof PromptInput> {}

export const Event = {
  Created,
  Updated,
  Removed,
  PrimaryChanged,
  Definitions: inventory(Created, Updated, Removed, PrimaryChanged),
}
