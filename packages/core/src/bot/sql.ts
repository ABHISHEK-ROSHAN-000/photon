import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { Model } from "@opencode/schema/model"
import type { Permission } from "@opencode/schema/permission"
import type { Bot } from "@opencode/schema/bot"
import type { SessionID } from "@opencode/schema/session-id"
import { Timestamps } from "../database/schema.sql.js"

export const BotTable = sqliteTable("bot", {
  id: text().$type<Bot.ID>().primaryKey(),
  name: text().notNull(),
  avatar: text(),
  description: text(),
  persona: text(),
  model: text({ mode: "json" }).$type<Model.Ref>(),
  tool_preset: text().$type<Bot.ToolPreset>().notNull(),
  tools: text({ mode: "json" }).$type<readonly string[]>().notNull(),
  permissions: text({ mode: "json" }).$type<Permission.Ruleset>().notNull(),
  workspace: text().notNull(),
  primary: integer({ mode: "boolean" }).notNull().default(false),
  /** The bot's one pinned conversation. Reset archives it and points this at a fresh session. */
  session_id: text().$type<SessionID>().notNull(),
  /** Sessions archived by reset, retained for 30 days by the purge sweep, then removed. */
  archived_sessions: text({ mode: "json" }).$type<readonly SessionID[]>().notNull().default([]),
  delegation_depth: integer().notNull().default(1),
  status: text().$type<Bot.Status>().notNull().default("active"),
  ...Timestamps,
})

/** One bot-to-bot delegation. `id` is the hidden child session id (`ses_del_…`). */
export const BotDelegationTable = sqliteTable("bot_delegation", {
  id: text().$type<SessionID>().primaryKey(),
  from_bot_id: text().$type<Bot.ID>().notNull(),
  to_bot_id: text().$type<Bot.ID>().notNull(),
  description: text().notNull(),
  prompt: text().notNull(),
  status: text().$type<Bot.DelegationStatus>().notNull().default("running"),
  output: text(),
  error: text(),
  ...Timestamps,
})
