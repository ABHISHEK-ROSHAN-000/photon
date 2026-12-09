export * as DelegateTools from "./delegate.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Bot } from "@opencode/schema/bot"
import { Effect, Schema } from "effect"
import { createHash } from "node:crypto"
import { Agent } from "../../agent.js"
import { Bot as BotService } from "../../bot.js"
import { Job } from "../../job.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { SessionSchema } from "../../session/schema.js"
import { SubagentCompletion } from "../../session/subagent-completion.js"
import { SubagentJob } from "../../session/subagent-job.js"

export const name = "delegate"
export const messageName = "message_agent"

const DelegateInput = Schema.Struct({
  bot: Schema.String.annotate({
    description: "Target bot ID from the available bots list (e.g. bot_…).",
  }),
  description: Schema.String.annotate({ description: "A short 3-5 word label for the task, displayed to the user" }),
  prompt: Schema.String.annotate({ description: "The task for the target bot to perform. Include all relevant context." }),
  sessionID: Schema.optionalKey(SessionSchema.ID).annotate({
    description: "Send a follow-up to an existing delegation's hidden session. Omit to start a new delegation.",
  }),
})

const DelegateOutput = Schema.Struct({
  sessionID: SessionSchema.ID,
  status: Schema.Literal("running"),
  output: Schema.String,
})

const MessageInput = Schema.Struct({
  bot: Schema.String.annotate({ description: "Target bot ID from the available bots list (e.g. bot_…). " }),
  message: Schema.String.annotate({
    description: "Message to deliver into the target bot's main conversation, where it can respond in its own chat.",
  }),
})

const MessageOutput = Schema.Struct({ message: Schema.String })

type DelegateMeta = {
  readonly fromBotID?: string
  readonly toBotID?: string
  readonly chain?: readonly string[]
}

const delegateMeta = (session: SessionSchema.Info): DelegateMeta => {
  const meta = session.metadata?.delegate
  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return {}

  const record = meta as Record<string, unknown>

  return {
    fromBotID: typeof record.fromBotID === "string" ? record.fromBotID : undefined,
    toBotID: typeof record.toBotID === "string" ? record.toBotID : undefined,
    chain: Array.isArray(record.chain) ? record.chain.filter((entry): entry is string => typeof entry === "string") : undefined,
  }
}

const callerBotID = (session: SessionSchema.Info): Bot.ID | undefined => {
  const raw = session.metadata?.botID

  return typeof raw === "string" && raw.startsWith("bot_") ? Bot.ID.make(raw) : undefined
}

/** Pure guard for one delegation hop. `chain` is the caller session's delegation chain (empty at a pinned bot session). */
export function delegationError(input: {
  readonly callerBotID: Bot.ID
  readonly chain: readonly string[]
  readonly target: Bot.Info
}): string | undefined {
  const { callerBotID: caller, chain, target } = input
  if (target.id === caller) return "A bot cannot delegate to itself."
  if (chain.includes(target.id)) return `Delegation cycle: ${target.name} is already in the delegation chain (${chain.join(" → ")}).`
  if (target.status === "paused") return `${target.name} is paused and cannot accept delegations.`
  const hop = chain.length + 1

  if (hop > target.delegationDepth)
    return `${target.name} accepts delegations up to depth ${target.delegationDepth}, but this would be hop ${hop}. Ask the user to raise its delegation depth in bot details.`

  return undefined
}

const childSessionID = (callID: string, targetID: Bot.ID) => {
  const hash = createHash("sha256").update(`${callID}:${targetID}`).digest("hex").slice(0, 20)

  return SessionSchema.ID.make(`ses_del_${hash}`)
}

const backgroundResult = (sessionID: SessionSchema.ID) => ({
  sessionID,
  status: "running" as const,
  output: [
    `The target bot is working in the background (sessionID: ${sessionID}). You will receive a <background-result kind="bot-delegate"> message when it goes idle, and again after each later round of work.`,
    "DO NOT sleep, poll, proactively check on its progress, or duplicate this work.",
    "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
    "To send it follow-ups while it runs, call delegate again with this sessionID.",
  ].join("\n"),
})

const delegateDescription = [
  "Delegates a task to another Photon bot. The target bot works in a hidden background session and the call returns immediately; you receive a `<background-result kind=\"bot-delegate\">` message with its result when it finishes.",
  "If the target bot's main conversation is busy when the delegation starts, the hidden session waits until that execution goes idle before it begins.",
  "Use delegate when you need the answer back in this conversation. Use message_agent when the other bot should know something or respond in its own conversation.",
  "Keep working on non-overlapping tasks, or briefly tell the user what you launched and end your response. Do not sleep, poll, or proactively check on the child's progress.",
  "New delegations start with fresh context, so include all relevant context and instructions when you don't pass a sessionID.",
].join("\n")

const messageDescription = [
  "Sends a message into another Photon bot's main conversation, where it appears as incoming input it can respond to in its own chat.",
  "Use message_agent to inform another bot or ask it something whose answer belongs in its conversation. Use delegate when you need a tracked job whose result returns to you.",
].join("\n")

export const Plugin = {
  id: "opencode.tool.delegate",
  effect: Effect.fn("DelegateTools.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const jobs = yield* Job.Service
    const bots = yield* BotService.Service
    const permission = yield* Permission.Service
    const subagents = yield* SubagentJob.Service
    const scope = yield* Effect.scope

    const failure = (message: string, error?: unknown) => new ToolFailure({ message, ...(error === undefined ? {} : { error }) })

    const resolveTarget = (raw: string) =>
      Effect.gen(function* () {
        if (!raw.startsWith("bot_")) return yield* failure(`Unknown bot: ${raw}. Use a bot ID from the available bots list.`)
        const target = yield* bots.get(Bot.ID.make(raw)).pipe(
          Effect.catchTag("Bot.NotFoundError", (error) => Effect.fail(failure(`Unknown bot: ${raw}`, error))),
        )

        return target
      })

    const watch = (childID: SessionSchema.ID) =>
      Effect.gen(function* () {
        let settled = false
        while (!settled) {
          yield* Effect.sleep("500 millis")
          const active = (yield* sessions.active).has(childID)
          const job = yield* jobs.get(childID).pipe(Effect.orElseSucceed(() => undefined))
          if (active || job?.status === "running") continue
          settled = true
          const messages = yield* sessions.messages({ sessionID: childID, limit: 50 }).pipe(Effect.orElseSucceed(() => []))
          const lastAssistant = [...messages].reverse().find((message) => message.type === "assistant")
          const output = SubagentCompletion.text(lastAssistant)
          if (job?.status === "error") {
            yield* bots.settleDelegation(childID, { status: "error", error: job.error ?? output })
          } else if (job?.status === "cancelled") {
            yield* bots.settleDelegation(childID, { status: "cancelled" })
          } else {
            yield* bots.settleDelegation(childID, { status: "completed", output })
          }
        }
      }).pipe(Effect.ignore)

    yield* ctx.tool.transform((editor) => {
      editor.add({
        name,
        description: delegateDescription,
        input: DelegateInput,
        output: DelegateOutput,
        options: { codemode: false },
        execute: (input, context) =>
          Effect.gen(function* () {
            const parent = yield* sessions
              .get(context.sessionID)
              .pipe(Effect.mapError((error) => failure(`Parent session not found: ${context.sessionID}`, error)))
            const callerID = callerBotID(parent)
            if (!callerID) return yield* failure("delegate is only available inside a bot conversation.")
            const caller = yield* bots
              .get(callerID)
              .pipe(Effect.catchTag("Bot.NotFoundError", (error) => Effect.fail(failure(`Calling bot not found: ${callerID}`, error))))
            const target = yield* resolveTarget(input.bot)
            const chain = delegateMeta(parent).chain ?? []
            const problem = delegationError({ callerBotID: callerID, chain, target })
            if (problem) return yield* failure(problem)
            yield* permission
              .assert({
                action: name,
                resources: [target.id],
                save: [target.id],
                ...Permission.invocation(context),
              })
              .pipe(Effect.mapError((error) => failure(`Delegation denied: ${target.id}`, error)))

            const existing =
              input.sessionID === undefined
                ? undefined
                : yield* sessions
                    .get(input.sessionID)
                    .pipe(Effect.mapError((error) => failure(`Delegation session not found: ${input.sessionID}`, error)))
            if (existing !== undefined) {
              const meta = delegateMeta(existing)
              if (meta.fromBotID !== callerID || meta.toBotID !== target.id)
                return yield* failure(`Session ${existing.id} is not a delegation from ${caller.name} to ${target.name}.`)
            }

            const targetSession = yield* sessions
              .get(target.sessionID)
              .pipe(Effect.mapError((error) => failure(`Target bot session not found: ${target.sessionID}`, error)))
            const active = yield* sessions.active
            const childActive = existing !== undefined && active.has(existing.id)
            const running =
              existing !== undefined &&
              (childActive || (yield* jobs.get(existing.id))?.status === "running")
            const waitForSessionID = !childActive && active.has(targetSession.id) ? targetSession.id : undefined
            const child =
              existing ??
              (yield* sessions
                .create({
                  id: childSessionID(context.id, target.id),
                  parentID: target.sessionID,
                  title: input.description,
                  agent: Agent.ID.make("bot"),
                  model: target.model ?? targetSession.model,
                  metadata: {
                    botID: target.id,
                    delegate: {
                      fromBotID: callerID,
                      toBotID: target.id,
                      fromSessionID: context.sessionID,
                      hop: chain.length + 1,
                      chain: [...chain, target.id],
                    },
                  },
                })
                .pipe(Effect.mapError((error) => failure(`Failed to start delegation to ${target.name}`, error))))
            if (existing === undefined && (child.parentID !== target.sessionID || delegateMeta(child).toBotID !== target.id))
              return yield* failure(`Delegation session ${child.id} does not belong to ${target.name}.`)

            yield* context.progress({ sessionID: child.id, status: "running" })
            yield* sessions
              .prompt({
                sessionID: child.id,
                text:
                  existing === undefined
                    ? [
                        "You are a Photon bot spawned by another bot through delegation.",
                        `Delegated by ${caller.name}. Do the task and reply with the result; it goes back to ${caller.name}, not to the user directly.`,
                        "",
                        input.prompt,
                      ].join("\n")
                    : input.prompt,
                ...(running && waitForSessionID === undefined ? {} : { resume: false }),
              })
              .pipe(Effect.mapError((error) => failure(`Failed to prompt ${target.name}: ${child.id}`, error)))

            const recovery = {
              kind: "subagent" as const,
              parentSessionID: context.sessionID,
              childSessionID: child.id,
              agent: target.name,
              description: input.description,
              fromBotID: callerID,
              toBotID: target.id,
              ...(waitForSessionID === undefined ? {} : { waitForSessionID }),
            }
            yield* subagents.start(recovery)
            if (existing === undefined) {
              yield* bots.recordDelegation({
                id: child.id,
                fromBotID: callerID,
                toBotID: target.id,
                description: input.description,
                prompt: input.prompt,
              })
            } else {
              yield* bots.reopenDelegation(child.id)
            }
            // Records the settled outcome for Bot details; delivery itself is the Job pipeline's.
            yield* watch(child.id).pipe(Effect.forkIn(scope))

            return backgroundResult(child.id)
          }).pipe(
            Effect.map((output) => ({
              output,
              content: output.output,
              metadata: { sessionID: output.sessionID, status: output.status },
            })),
          ),
      })

      editor.add({
        name: messageName,
        description: messageDescription,
        input: MessageInput,
        output: MessageOutput,
        options: { codemode: false },
        execute: (input, context) =>
          Effect.gen(function* () {
            const parent = yield* sessions
              .get(context.sessionID)
              .pipe(Effect.mapError((error) => failure(`Parent session not found: ${context.sessionID}`, error)))
            const callerID = callerBotID(parent)
            if (!callerID) return yield* failure("message_agent is only available inside a bot conversation.")
            const target = yield* resolveTarget(input.bot)
            if (target.id === callerID) return yield* failure("A bot cannot message itself.")
            yield* permission
              .assert({
                action: messageName,
                resources: [target.id],
                save: [target.id],
                ...Permission.invocation(context),
              })
              .pipe(Effect.mapError((error) => failure(`Messaging denied: ${target.id}`, error)))
            yield* bots
              .prompt(target.id, { text: input.message, delivery: "steer" })
              .pipe(Effect.mapError((error) => failure(error instanceof Error ? error.message : `Failed to message ${target.name}`, error)))

            return { message: `Message delivered to ${target.name}'s conversation.` }
          }).pipe(
            Effect.map((output) => ({ output, content: output.message })),
          ),
      })
    })

    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        const available = (yield* bots.list()).filter((bot) => bot.status === "active")
        if (available.length === 0) return
        const lines = [
          "",
          "Available bots:",
          ...available.map(
            (bot) => `- ${bot.id} (${bot.name}): ${bot.description ?? "No description."} Delegation depth: ${bot.delegationDepth}.`,
          ),
        ]
        for (const toolName of [name, messageName]) {
          const tool = event.tools[toolName]
          if (tool) tool.description = [tool.description, ...lines].join("\n")
        }
      }).pipe(Effect.ignore)
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
}
