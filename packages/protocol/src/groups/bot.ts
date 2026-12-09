import { Bot } from "@opencode/schema/bot"
import { Session } from "@opencode/schema/session"
import { SessionInbox } from "@opencode/schema/session-inbox"
import { SessionMessage } from "@opencode/schema/session-message"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema, OpenApi } from "effect/http-api"
import { BotNotFoundError, InvalidRequestError, SessionNotFoundError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const errors = [BotNotFoundError] as const
const params = { botID: Bot.ID }
const annotations = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({
    identifier: `experimental.bot.${identifier}`,
    summary,
    description: `${description} ${EXPERIMENTAL}`,
    transform: (operation) => ({ ...operation, tags: ["experimental"] }),
  })

export const RemovePayload = Schema.Struct({
  replacementID: Bot.ID.pipe(Schema.optional).annotate({
    description: "Bot that becomes primary when the primary bot is deleted.",
  }),
}).annotate({ identifier: "Bot.RemovePayload" })
export type RemovePayload = typeof RemovePayload.Type

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const BotEndpoints = [
  HttpApiEndpoint.get("bot.list", "/api/experimental/bot", {
    success: Schema.Struct({ data: Schema.Array(Bot.RosterEntry) }),
  }).annotateMerge(
    annotations("list", "List bots", "List every bot with roster activity data, oldest first."),
  ),
  HttpApiEndpoint.post("bot.create", "/api/experimental/bot", {
    payload: Bot.CreateInput,
    success: Schema.Struct({ data: Bot.Info }),
    error: [BotNotFoundError, InvalidRequestError],
  }).annotateMerge(annotations("create", "Create bot", "Create a bot with its workspace and pinned conversation.")),
  HttpApiEndpoint.get("bot.get", "/api/experimental/bot/:botID", {
    params,
    success: Schema.Struct({ data: Bot.Info }),
    error: errors,
  }).annotateMerge(annotations("get", "Get bot", "Read one bot.")),
  HttpApiEndpoint.patch("bot.update", "/api/experimental/bot/:botID", {
    params,
    payload: Bot.UpdateInput,
    success: Schema.Struct({ data: Bot.Info }),
    error: [...errors, InvalidRequestError],
  }).annotateMerge(annotations("update", "Update bot", "Update editable bot fields.")),
  HttpApiEndpoint.post("bot.remove", "/api/experimental/bot/:botID/remove", {
    params,
    payload: RemovePayload,
    success: HttpApiSchema.NoContent,
    error: [...errors, InvalidRequestError],
  }).annotateMerge(
    annotations("remove", "Remove bot", "Delete a bot, its sessions, and its workspace. Deleting the primary bot requires a replacement."),
  ),
  HttpApiEndpoint.post("bot.prompt", "/api/experimental/bot/:botID/prompt", {
    params,
    payload: Bot.PromptInput,
    success: Schema.Struct({ data: SessionInbox.Info }),
    error: [...errors, InvalidRequestError, SessionNotFoundError],
  }).annotateMerge(annotations("prompt", "Prompt bot", "Send a message to the bot's pinned conversation.")),
  HttpApiEndpoint.post("bot.interrupt", "/api/experimental/bot/:botID/interrupt", {
    params,
    success: Schema.Struct({ data: Schema.Struct({ interrupted: Schema.Boolean }) }),
    error: errors,
  }).annotateMerge(annotations("interrupt", "Interrupt bot", "Interrupt work running in the bot's conversation.")),
  HttpApiEndpoint.post("bot.reset", "/api/experimental/bot/:botID/reset", {
    params,
    payload: Schema.optional(Bot.ResetInput),
    success: Schema.Struct({ data: Bot.Info }),
    error: [...errors, InvalidRequestError],
  }).annotateMerge(
    annotations("reset", "Reset bot", "Stop the pinned conversation and archive it, or delete it when purge is true."),
  ),
  HttpApiEndpoint.post("bot.setPrimary", "/api/experimental/bot/:botID/set-primary", {
    params,
    success: Schema.Struct({ data: Bot.Info }),
    error: errors,
  }).annotateMerge(annotations("setPrimary", "Set primary bot", "Make one bot the primary bot.")),
  HttpApiEndpoint.get("bot.pending", "/api/experimental/bot/:botID/pending", {
    params,
    success: Schema.Struct({ data: Schema.Array(SessionInbox.Info) }),
    error: errors,
  }).annotateMerge(annotations("pending", "List pending bot input", "List unpromoted inbox items in the bot's conversation.")),
  HttpApiEndpoint.get("bot.log", "/api/experimental/bot/:botID/log", {
    params,
    success: Schema.Struct({ data: Schema.Array(SessionMessage.Info) }),
    error: [...errors, InvalidRequestError],
  }).annotateMerge(annotations("log", "Read bot transcript", "Read the bot's pinned conversation transcript.")),
  HttpApiEndpoint.get("bot.history", "/api/experimental/bot/:botID/history", {
    params,
    success: Schema.Struct({ data: Schema.Array(Session.Info) }),
    error: errors,
  }).annotateMerge(
    annotations("history", "List archived bot conversations", "List archived conversations retained after reset, newest first."),
  ),
  HttpApiEndpoint.get("bot.delegations", "/api/experimental/bot/:botID/delegations", {
    params,
    success: Schema.Struct({ data: Schema.Array(Bot.Delegation) }),
    error: errors,
  }).annotateMerge(
    annotations(
      "delegations",
      "List bot delegations",
      "List delegations sent or received by one bot, newest first. Delegation child sessions are internal and never appear as conversations.",
    ),
  ),
] as const
