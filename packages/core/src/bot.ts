export * as Bot from "./bot.js"

import { asc, desc, eq } from "drizzle-orm"
import { Clock, Context, DateTime, Duration, Effect, Layer, Schedule, Schema } from "effect"
import { Bot } from "@opencode/schema/bot"
import type { SessionID } from "@opencode/schema/session-id"
import { Agent } from "./agent.js"
import { Bus } from "./bus.js"
import { Database } from "./database/database.js"
import { Location } from "./location.js"
import { AbsolutePath } from "@opencode/schema/schema"
import { Session } from "./session.js"
import { SessionMessage } from "./session/message.js"
import { BotTable, BotDelegationTable } from "./bot/sql.js"
import { makeGlobalNode, Node } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import path from "node:path"

export const ID = Bot.ID
export type ID = Bot.ID

export const Info = Bot.Info
export type Info = Bot.Info

export const ToolPreset = Bot.ToolPreset
export type ToolPreset = Bot.ToolPreset

export const Status = Bot.Status
export type Status = Bot.Status

export const Event = Bot.Event

export const CreateInput = Bot.CreateInput
export type CreateInput = Bot.CreateInput

export const UpdateInput = Bot.UpdateInput
export type UpdateInput = Bot.UpdateInput

export const ResetInput = Bot.ResetInput
export type ResetInput = Bot.ResetInput

export const PromptInput = Bot.PromptInput
export type PromptInput = Bot.PromptInput

export const RosterEntry = Bot.RosterEntry
export type RosterEntry = Bot.RosterEntry

export const Delegation = Bot.Delegation
export type Delegation = Bot.Delegation

export type RecordDelegationInput = {
  readonly id: SessionID
  readonly fromBotID: ID
  readonly toBotID: ID
  readonly description: string
  readonly prompt: string
}

export type SettleDelegationInput =
  | { readonly status: "completed"; readonly output: string }
  | { readonly status: "error"; readonly error: string }
  | { readonly status: "cancelled" }

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("Bot.NotFoundError", {
  botID: ID,
  message: Schema.String,
}) {}

export class InvalidError extends Schema.TaggedError<InvalidError>()("Bot.InvalidError", {
  message: Schema.String,
}) {}

/** Tools a reader bot may use: information gathering only, never mutation or sending. Google reads included; every Gmail/Calendar/Drive write or send tool is absent. */
export const READER_TOOLS: readonly string[] = [
  "read",
  "glob",
  "grep",
  "webfetch",
  "websearch",
  "gmail_search",
  "gmail_read",
  "calendar_list",
  "calendar_events",
  "drive_search",
  "drive_read",
]

const AGENT_ID = Agent.ID.make("bot")
const RETENTION_MS = Duration.toMillis(Duration.days(30))
const SWEEP_INTERVAL = Duration.hours(1)

type Row = typeof BotTable.$inferSelect

export interface Interface {
  /** Returns every bot, oldest first. */
  readonly list: () => Effect.Effect<Info[]>
  /** Returns one bot by ID. */
  readonly get: (id: ID) => Effect.Effect<Info, NotFoundError>
  /** Creates a bot, its workspace, and its pinned conversation session. */
  readonly create: (input: Bot.CreateInput) => Effect.Effect<Info, InvalidError | NotFoundError>
  /** Updates editable bot fields and rewrites the workspace agent configuration. */
  readonly update: (id: ID, input: Bot.UpdateInput) => Effect.Effect<Info, NotFoundError | InvalidError>
  /**
   * Deletes a bot, its pinned and archived sessions, and its workspace. Deleting the primary bot
   * requires `replacementID` naming the bot that becomes primary instead.
   */
  readonly remove: (id: ID, replacementID?: ID) => Effect.Effect<void, NotFoundError | InvalidError>
  /** Admits a user message to the bot's pinned conversation and wakes it. */
  readonly prompt: (
    id: ID,
    input: {
      readonly id?: Bot.PromptInput["id"]
      readonly text: string
      readonly delivery?: "steer" | "queue"
    },
  ) => Effect.Effect<import("@opencode/schema/session-inbox").SessionInbox.Info, NotFoundError | InvalidError>
  /** Interrupts work running in the bot's pinned conversation. */
  readonly interrupt: (id: ID) => Effect.Effect<boolean, NotFoundError>
  /** Interrupts and settles the pinned conversation, then archives or deletes it before repointing. */
  readonly reset: (id: ID, input?: Bot.ResetInput) => Effect.Effect<Info, NotFoundError | InvalidError>
  /** Whether a Session is the current pinned conversation of any Bot. */
  readonly isPinnedSession: (sessionID: SessionID) => Effect.Effect<boolean>
  /** Makes one bot the primary bot, clearing the flag everywhere else. */
  readonly setPrimary: (id: ID) => Effect.Effect<Info, NotFoundError>
  /** Unpromoted inbox items waiting in the bot's pinned conversation. */
  readonly pending: (id: ID) => Effect.Effect<ReadonlyArray<import("@opencode/schema/session-inbox").SessionInbox.Info>, NotFoundError>
  /** Full visible transcript of the bot's pinned conversation. */
  readonly log: (id: ID) => Effect.Effect<ReadonlyArray<import("@opencode/schema/session-message").SessionMessage.Info>, NotFoundError | InvalidError>
  /** Purges archived bot sessions older than the 30-day retention window. */
  readonly purgeArchived: () => Effect.Effect<void>
  /** Bots enriched with last conversation activity, a preview snippet, and running state for roster display. */
  readonly roster: () => Effect.Effect<RosterEntry[]>
  /** Archived conversations retained by reset, newest first. Sessions already purged are skipped. */
  readonly history: (
    id: ID,
  ) => Effect.Effect<ReadonlyArray<import("@opencode/schema/session").Session.Info>, NotFoundError>
  /** Persists a delegation record when its background job starts. */
  readonly recordDelegation: (input: RecordDelegationInput) => Effect.Effect<void>
  /** Reopens a settled delegation for a follow-up round. */
  readonly reopenDelegation: (id: import("@opencode/schema/session-id").SessionID) => Effect.Effect<void>
  /** Settles a delegation record with its outcome. */
  readonly settleDelegation: (
    id: import("@opencode/schema/session-id").SessionID,
    outcome: SettleDelegationInput,
  ) => Effect.Effect<void>
  /** Delegations involving one bot (sent or received), newest first. */
  readonly delegations: (id: ID) => Effect.Effect<Delegation[], NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Bot") {}

type BotFields = {
  readonly name: string
  readonly description?: string
  readonly persona?: string
  readonly model?: Bot.Info["model"]
  readonly toolPreset: Bot.ToolPreset
  readonly tools: readonly string[]
  readonly permissions: Bot.Info["permissions"]
  readonly workspace: string
}

const effectiveTools = (preset: Bot.ToolPreset, tools: readonly string[]): readonly string[] | undefined => {
  if (preset === "reader") return READER_TOOLS
  if (preset === "custom") return tools
  return tools.length > 0 ? tools : undefined
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const global = yield* Global.Service
    const fs = yield* FSUtil.Service
    const sessions = yield* Session.Service

    const stored = (row: Row): Info => ({
      id: row.id,
      name: row.name,
      ...(row.avatar === null ? {} : { avatar: row.avatar }),
      ...(row.description === null ? {} : { description: row.description }),
      ...(row.persona === null ? {} : { persona: row.persona }),
      ...(row.model === null ? {} : { model: row.model }),
      toolPreset: row.tool_preset,
      tools: row.tools,
      permissions: row.permissions,
      workspace: AbsolutePath.make(row.workspace),
      primary: row.primary,
      sessionID: row.session_id,
      delegationDepth: row.delegation_depth,
      status: row.status,
      time: { created: DateTime.makeUnsafe(row.time_created), updated: DateTime.makeUnsafe(row.time_updated) },
    })

    const find = (id: ID) =>
      db.select().from(BotTable).where(eq(BotTable.id, id)).get().pipe(Effect.orDie)

    const isPinnedSession = Effect.fnUntraced(function* (sessionID: SessionID) {
      return !!(yield* db
        .select({ id: BotTable.id })
        .from(BotTable)
        .where(eq(BotTable.session_id, sessionID))
        .get()
        .pipe(Effect.orDie))
    })

    const requireBot = Effect.fnUntraced(function* (id: ID) {
      const row = yield* find(id)
      if (!row) return yield* new NotFoundError({ botID: id, message: `Bot not found: ${id}` })
      return row
    })

    const writeWorkspace = Effect.fnUntraced(function* (fields: BotFields) {
      yield* fs.ensureDir(fields.workspace)
      const agentsMd = [
        `# ${fields.name}`,
        "",
        ...(fields.description ? [fields.description, ""] : []),
        "## Persona",
        "",
        fields.persona ?? "You are a helpful Photon bot.",
        "",
        "## Workspace",
        "",
        "This directory is your personal workspace. Work here by default.",
        "",
      ].join("\n")
      yield* fs.writeFileString(path.join(fields.workspace, "AGENTS.md"), agentsMd)
      const tools = effectiveTools(fields.toolPreset, fields.tools)
      const agent: Record<string, unknown> = {
        name: fields.name,
        description: fields.description ?? fields.name,
        mode: "primary",
        ...(fields.persona === undefined ? {} : { system: fields.persona }),
        ...(fields.model === undefined
          ? {}
          : {
              model: {
                providerID: fields.model.providerID,
                model: fields.model.id,
                ...(fields.model.variant === undefined ? {} : { variant: fields.model.variant }),
              },
            }),
        ...(tools === undefined ? {} : { tools: [...tools] }),
        ...(fields.permissions.length > 0 ? { permissions: fields.permissions } : {}),
      }
      yield* fs.writeFileString(
        path.join(fields.workspace, "opencode.json"),
        JSON.stringify({ agents: { bot: agent } }, null, 2) + "\n",
      )
    })

    const createSession = Effect.fnUntraced(function* (id: ID, fields: BotFields) {
      return yield* sessions
        .create({
          location: Location.Ref.make({ directory: AbsolutePath.make(fields.workspace) }),
          agent: AGENT_ID,
          title: fields.name,
          ...(fields.model === undefined ? {} : { model: fields.model }),
          metadata: { botID: id },
        })
        .pipe(
          Effect.catchTag("Session.NotFoundError", (error) =>
            Effect.fail(new InvalidError({ message: `Could not create the bot session: ${error.message}` })),
          ),
        )
    })

    const list = Effect.fn("Bot.list")(function* () {
      const rows = yield* db
        .select()
        .from(BotTable)
        .orderBy(asc(BotTable.time_created), asc(BotTable.id))
        .all()
        .pipe(Effect.orDie)
      return rows.map(stored)
    })

    const get = Effect.fn("Bot.get")(function* (id: ID) {
      return stored(yield* requireBot(id))
    })

    const create = Effect.fn("Bot.create")(function* (input: Bot.CreateInput) {
      const id = input.id ?? Bot.ID.create()
      if (yield* find(id)) return yield* new InvalidError({ message: `Bot already exists: ${id}` })
      const workspace = path.join(path.dirname(global.data), "agents", id, "workspace")
      const fields: BotFields = {
        name: input.name,
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.persona === undefined ? {} : { persona: input.persona }),
        ...(input.model === undefined ? {} : { model: input.model }),
        toolPreset: input.toolPreset ?? "standard",
        tools: input.tools ?? [],
        permissions: input.permissions ?? [],
        workspace,
      }
      yield* writeWorkspace(fields).pipe(
        Effect.mapError((error) =>
          error instanceof InvalidError
            ? error
            : new InvalidError({ message: error instanceof Error ? error.message : "Could not write the bot workspace" }),
        ),
      )
      const session = yield* createSession(id, fields)
      const now = yield* Clock.currentTimeMillis
      yield* db
        .transaction((tx) =>
          Effect.gen(function* () {
            const existing = yield* tx.select({ id: BotTable.id, primary: BotTable.primary }).from(BotTable).all()
            const primaryID =
              input.primary === true || !existing.some((bot) => bot.primary)
                ? id
                : (existing.find((bot) => bot.primary)?.id ?? id)
            yield* tx.update(BotTable).set({ primary: false }).run()
            if (primaryID !== id)
              yield* tx.update(BotTable).set({ primary: true }).where(eq(BotTable.id, primaryID)).run()
            yield* tx
              .insert(BotTable)
              .values({
                id,
                name: fields.name,
                avatar: input.avatar ?? null,
                description: fields.description ?? null,
                persona: fields.persona ?? null,
                model: fields.model ?? null,
                tool_preset: fields.toolPreset,
                tools: [...fields.tools],
                permissions: fields.permissions,
                workspace,
                primary: primaryID === id,
                session_id: session.id,
                archived_sessions: [],
                delegation_depth: input.delegationDepth ?? 1,
                status: "active",
                time_created: now,
                time_updated: now,
              })
              .run()
          }),
        )
        .pipe(Effect.orDie)
      yield* bus.publish(Bot.Event.Created, { botID: id }, { global: true })
      return stored(yield* requireBot(id))
    })

    const update = Effect.fn("Bot.update")(function* (id: ID, input: Bot.UpdateInput) {
      const row = yield* requireBot(id)
      const fields: BotFields = {
        name: input.name ?? row.name,
        description:
          input.description === undefined ? (row.description ?? undefined) : input.description || undefined,
        persona: input.persona === undefined ? (row.persona ?? undefined) : input.persona || undefined,
        model: input.model ?? row.model ?? undefined,
        toolPreset: input.toolPreset ?? row.tool_preset,
        tools: input.tools ?? row.tools,
        permissions: input.permissions ?? row.permissions,
        workspace: row.workspace,
      }
      yield* writeWorkspace(fields).pipe(
        Effect.mapError((error) =>
          error instanceof InvalidError
            ? error
            : new InvalidError({ message: error instanceof Error ? error.message : "Could not write the bot workspace" }),
        ),
      )
      const now = yield* Clock.currentTimeMillis
      yield* db
        .update(BotTable)
        .set({
          name: fields.name,
          avatar: input.avatar ?? row.avatar,
          description: fields.description ?? null,
          persona: fields.persona ?? null,
          model: fields.model ?? null,
          tool_preset: fields.toolPreset,
          tools: [...fields.tools],
          permissions: fields.permissions,
          delegation_depth: input.delegationDepth ?? row.delegation_depth,
          status: input.status ?? row.status,
          time_updated: now,
        })
        .where(eq(BotTable.id, id))
        .run()
        .pipe(Effect.orDie)
      yield* bus.publish(Bot.Event.Updated, { botID: id }, { global: true })
      return stored(yield* requireBot(id))
    })

    const remove = Effect.fn("Bot.remove")(function* (id: ID, replacementID?: ID) {
      const row = yield* requireBot(id)
      if (row.primary && replacementID === undefined) {
        const remaining = yield* db.select({ id: BotTable.id }).from(BotTable).all().pipe(Effect.orDie)
        if (remaining.length > 1)
          return yield* new InvalidError({
            message: "Choose a replacement primary bot before deleting the primary bot",
          })
      }
      if (replacementID !== undefined) {
        if (replacementID === id)
          return yield* new InvalidError({ message: "The replacement primary cannot be the bot being deleted" })
        yield* requireBot(replacementID)
      }
      yield* db
        .transaction((tx) =>
          Effect.gen(function* () {
            const remaining = (yield* tx.select({ id: BotTable.id, primary: BotTable.primary }).from(BotTable).all())
              .filter((bot) => bot.id !== id)
            const primaryID = replacementID ?? remaining.find((bot) => bot.primary)?.id ?? remaining[0]?.id
            yield* tx.update(BotTable).set({ primary: false }).run()
            if (primaryID !== undefined)
              yield* tx.update(BotTable).set({ primary: true }).where(eq(BotTable.id, primaryID)).run()
            yield* tx.delete(BotTable).where(eq(BotTable.id, id)).run()
          }),
        )
        .pipe(Effect.orDie)
      yield* sessions.remove(row.session_id).pipe(Effect.ignore)
      yield* Effect.forEach(row.archived_sessions, (sessionID) => sessions.remove(sessionID).pipe(Effect.ignore), {
        discard: true,
      })
      yield* fs.remove(path.dirname(row.workspace), { recursive: true, force: true }).pipe(Effect.ignore)
      yield* bus.publish(Bot.Event.Removed, { botID: id }, { global: true })
    })

    const prompt = Effect.fn("Bot.prompt")(function* (
      id: ID,
      input: { readonly id?: Bot.PromptInput["id"]; readonly text: string; readonly delivery?: "steer" | "queue" },
    ) {
      const row = yield* requireBot(id)
      if (row.status === "paused")
        return yield* new InvalidError({ message: `Bot is paused: ${row.name}` })
      return yield* sessions
        .prompt({
          sessionID: row.session_id,
          ...(input.id === undefined ? {} : { id: input.id }),
          text: input.text,
          ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
        })
        .pipe(
          Effect.catchTag("Session.NotFoundError", (error) =>
            Effect.fail(new InvalidError({ message: `Bot session not found: ${error.sessionID}` })),
          ),
          Effect.catch((error) =>
            Effect.fail(
              new InvalidError({
                message: error instanceof Error ? error.message : `Could not prompt bot ${row.name}`,
              }),
            ),
          ),
        )
    })

    const interrupt = Effect.fn("Bot.interrupt")(function* (id: ID) {
      const row = yield* requireBot(id)
      return yield* sessions.interrupt(row.session_id)
    })

    const reset = Effect.fn("Bot.reset")(function* (id: ID, input: Bot.ResetInput = {}) {
      const row = yield* requireBot(id)
      if (input.purge) {
        yield* sessions.remove(row.session_id).pipe(Effect.catchTag("Session.NotFoundError", () => Effect.void))
      } else {
        yield* sessions.interrupt(row.session_id)
        yield* sessions.wait(row.session_id).pipe(Effect.catchTag("Session.NotFoundError", () => Effect.void))
        yield* sessions.archive(row.session_id).pipe(Effect.catchTag("Session.NotFoundError", () => Effect.void))
      }
      const fields: BotFields = {
        name: row.name,
        ...(row.description === null ? {} : { description: row.description }),
        ...(row.persona === null ? {} : { persona: row.persona }),
        ...(row.model === null ? {} : { model: row.model }),
        toolPreset: row.tool_preset,
        tools: row.tools,
        permissions: row.permissions,
        workspace: row.workspace,
      }
      const session = yield* createSession(id, fields)
      const now = yield* Clock.currentTimeMillis
      yield* db
        .update(BotTable)
        .set({
          session_id: session.id,
          archived_sessions: input.purge ? row.archived_sessions : [...row.archived_sessions, row.session_id],
          time_updated: now,
        })
        .where(eq(BotTable.id, id))
        .run()
        .pipe(Effect.orDie)
      yield* bus.publish(Bot.Event.Updated, { botID: id }, { global: true })
      return stored(yield* requireBot(id))
    })

    const setPrimary = Effect.fn("Bot.setPrimary")(function* (id: ID) {
      yield* requireBot(id)
      const now = yield* Clock.currentTimeMillis
      yield* db
        .transaction((tx) =>
          Effect.gen(function* () {
            yield* tx.update(BotTable).set({ primary: false }).run()
            yield* tx
              .update(BotTable)
              .set({ primary: true, time_updated: now })
              .where(eq(BotTable.id, id))
              .run()
          }),
        )
        .pipe(Effect.orDie)
      yield* bus.publish(Bot.Event.PrimaryChanged, { botID: id }, { global: true })
      return stored(yield* requireBot(id))
    })

    const pending = Effect.fn("Bot.pending")(function* (id: ID) {
      const row = yield* requireBot(id)
      return yield* sessions.inbox(row.session_id).pipe(
        Effect.catchTag("Session.NotFoundError", () =>
          Effect.fail(new NotFoundError({ botID: id, message: `Bot session not found for bot: ${id}` })),
        ),
      )
    })

    const log = Effect.fn("Bot.log")(function* (id: ID) {
      const row = yield* requireBot(id)
      return yield* sessions.context(row.session_id).pipe(
        Effect.catchTag("Session.NotFoundError", () =>
          Effect.fail(new NotFoundError({ botID: id, message: `Bot session not found for bot: ${id}` })),
        ),
        Effect.catchTag("Session.MessageDecodeError", (error) =>
          Effect.fail(new InvalidError({ message: error.message })),
        ),
      )
    })

    const purgeArchived = Effect.fnUntraced(function* () {
      const now = yield* Clock.currentTimeMillis
      const cutoff = now - RETENTION_MS
      const rows = yield* db.select().from(BotTable).all().pipe(Effect.orDie)
      for (const row of rows) {
        const kept: Row["archived_sessions"][number][] = []
        for (const sessionID of row.archived_sessions) {
          const session = yield* sessions.get(sessionID).pipe(Effect.option)
          if (session._tag === "None") continue
          const archived = session.value.time.archived
          if (archived !== undefined && DateTime.toEpochMillis(archived) < cutoff) {
            yield* sessions.remove(sessionID).pipe(Effect.ignore)
            continue
          }
          kept.push(sessionID)
        }
        if (kept.length !== row.archived_sessions.length)
          yield* db
            .update(BotTable)
            .set({ archived_sessions: kept })
            .where(eq(BotTable.id, row.id))
            .run()
            .pipe(Effect.orDie)
      }
    })

    const previewOf = (messages: ReadonlyArray<SessionMessage.Info>): string | undefined => {
      for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index]
        if (!message) continue
        if (message.type === "user" && message.text.trim())
          return message.text.replace(/\s+/g, " ").trim().slice(0, 80)
        if (message.type === "assistant") {
          const text = message.content
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join(" ")
            .trim()
          if (text) return text.replace(/\s+/g, " ").slice(0, 80)
        }
      }
      return undefined
    }

    const roster = Effect.fn("Bot.roster")(function* () {
      const rows = yield* db
        .select()
        .from(BotTable)
        .orderBy(asc(BotTable.time_created), asc(BotTable.id))
        .all()
        .pipe(Effect.orDie)
      const active = yield* sessions.active
      const entries: RosterEntry[] = []
      for (const row of rows) {
        const messages: ReadonlyArray<SessionMessage.Info> = yield* sessions
          .context(row.session_id)
          .pipe(Effect.catch(() => Effect.succeed([] as ReadonlyArray<SessionMessage.Info>)))
        const last = messages[messages.length - 1]
        let preview = previewOf(messages)
        let activity = last ? DateTime.toEpochMillis(last.time.created) : row.time_updated
        // A just-admitted message is still in the inbox, ahead of the transcript: preview it so the
        // roster reflects what the user last said without waiting for delivery.
        const inbox = yield* sessions
          .inbox(row.session_id)
          .pipe(Effect.catch(() => Effect.succeed([] as ReadonlyArray<import("@opencode/schema/session-inbox").SessionInbox.Info>)))
        for (let index = inbox.length - 1; index >= 0; index--) {
          const item = inbox[index]
          if (!item || item.type !== "user") continue
          const at = DateTime.toEpochMillis(item.time.created)
          const text = item.payload.text.replace(/\s+/g, " ").trim()
          if (text) preview = text.slice(0, 80)
          if (at > activity) activity = at
          break
        }
        entries.push({
          ...stored(row),
          ...(preview === undefined ? {} : { lastPreview: preview }),
          lastActivityAt: DateTime.makeUnsafe(activity),
          running: active.has(row.session_id),
        })
      }
      return entries
    })

    const history = Effect.fn("Bot.history")(function* (id: ID) {
      const row = yield* requireBot(id)
      const archived: Array<import("@opencode/schema/session").Session.Info> = []
      for (const sessionID of row.archived_sessions) {
        const session = yield* sessions.get(sessionID).pipe(Effect.option)
        if (session._tag === "Some") archived.push(session.value)
      }
      return archived.sort(
        (a, b) =>
          DateTime.toEpochMillis(b.time.archived ?? b.time.updated) -
          DateTime.toEpochMillis(a.time.archived ?? a.time.updated),
      )
    })

    type DelegationRow = typeof BotDelegationTable.$inferSelect

    const storedDelegation = (row: DelegationRow): Delegation => ({
      id: row.id,
      fromBotID: row.from_bot_id,
      toBotID: row.to_bot_id,
      description: row.description,
      prompt: row.prompt,
      status: row.status,
      ...(row.output === null ? {} : { output: row.output }),
      ...(row.error === null ? {} : { error: row.error }),
      time: {
        created: DateTime.makeUnsafe(row.time_created),
        updated: DateTime.makeUnsafe(row.time_updated),
        ...(row.status === "running" ? {} : { completed: DateTime.makeUnsafe(row.time_updated) }),
      },
    })

    const recordDelegation = Effect.fn("Bot.recordDelegation")(function* (input: RecordDelegationInput) {
      yield* db
        .insert(BotDelegationTable)
        .values({
          id: input.id,
          from_bot_id: input.fromBotID,
          to_bot_id: input.toBotID,
          description: input.description,
          prompt: input.prompt,
          status: "running",
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
    })

    const reopenDelegation = Effect.fn("Bot.reopenDelegation")(function* (
      id: import("@opencode/schema/session-id").SessionID,
    ) {
      yield* db
        .update(BotDelegationTable)
        .set({ status: "running", output: null, error: null })
        .where(eq(BotDelegationTable.id, id))
        .run()
        .pipe(Effect.orDie)
    })

    const settleDelegation = Effect.fn("Bot.settleDelegation")(function* (
      id: import("@opencode/schema/session-id").SessionID,
      outcome: SettleDelegationInput,
    ) {
      yield* db
        .update(BotDelegationTable)
        .set({
          status: outcome.status,
          output: outcome.status === "completed" ? outcome.output : null,
          error: outcome.status === "error" ? outcome.error : null,
        })
        .where(eq(BotDelegationTable.id, id))
        .run()
        .pipe(Effect.orDie)
    })

    const delegations = Effect.fn("Bot.delegations")(function* (id: ID) {
      yield* requireBot(id)
      const rows = yield* db
        .select()
        .from(BotDelegationTable)
        .orderBy(desc(BotDelegationTable.time_created))
        .limit(200)
        .pipe(Effect.orDie)

      return rows.filter((row) => row.from_bot_id === id || row.to_bot_id === id).slice(0, 100).map(storedDelegation)
    })

    return Service.of({
      list,
      get,
      create,
      update,
      remove,
      prompt,
      interrupt,
      reset,
      isPinnedSession,
      setPrimary,
      pending,
      log,
      purgeArchived,
      roster,
      history,
      recordDelegation,
      reopenDelegation,
      settleDelegation,
      delegations,
    })
  }),
)

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Global.node, FSUtil.node, Session.node],
})

export const purgeNode = makeGlobalNode({
  name: "bot-retention",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const bot = yield* Service
      yield* bot
        .purgeArchived()
        .pipe(
          Effect.ignoreCause({ log: "Error", message: "Bot retention sweep failed" }),
          Effect.repeat(Schedule.spaced(SWEEP_INTERVAL)),
          Effect.forkScoped,
        )
    }),
  ),
  deps: [node],
})
