import { describe, expect } from "bun:test"
import { DateTime, Effect, Layer, Schema, Stream } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Bot } from "@opencode/core/bot"
import { Bot as BotSchema } from "@opencode/schema/bot"
import { AbsolutePath } from "@opencode/schema/schema"
import { Job } from "@opencode/core/job"
import { Session } from "@opencode/core/session"
import { SessionSchema } from "@opencode/core/session/schema"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { Tool } from "@opencode/core/tool"
import { DelegateTools } from "@opencode/core/tool/plugin/delegate"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const chiefID = BotSchema.ID.make("bot_chief")
const researchID = BotSchema.ID.make("bot_research")
const parentID = SessionSchema.ID.make("ses_parent")
const targetPinnedID = SessionSchema.ID.make("ses_target_pinned")

const time = DateTime.makeUnsafe(1700000000000)

function botInfo(input: { id: BotSchema.ID; name: string; sessionID: SessionSchema.ID; delegationDepth?: number; status?: BotSchema.Status }): Bot.Info {
  return {
    id: input.id,
    name: input.name,
    description: `${input.name} description`,
    toolPreset: "standard",
    tools: [],
    permissions: [],
    workspace: AbsolutePath.make(`/bots/${input.id}`),
    primary: input.id === chiefID,
    sessionID: input.sessionID,
    delegationDepth: input.delegationDepth ?? 1,
    status: input.status ?? "active",
    time: { created: time, updated: time },
  } as Bot.Info
}

const chief = botInfo({ id: chiefID, name: "Chief", sessionID: parentID, delegationDepth: 2 })
const research = botInfo({ id: researchID, name: "Research", sessionID: targetPinnedID })

function sessionInfo(input: {
  id: SessionSchema.ID
  parentID?: SessionSchema.ID
  metadata?: Record<string, Schema.Json>
}): SessionSchema.Info {
  return {
    id: input.id,
    parentID: input.parentID,
    title: input.id,
    agent: "bot",
    location: { directory: "/bots" },
    metadata: input.metadata ?? {},
    time: { created: time, updated: time, archived: undefined, busy: undefined, idle: undefined },
  } as unknown as SessionSchema.Info
}

const parent = sessionInfo({ id: parentID, metadata: { botID: chiefID } })
const targetPinned = sessionInfo({ id: targetPinnedID, metadata: { botID: researchID } })

interface Captured {
  create?: Record<string, unknown>
  prompt?: Record<string, unknown>
  recovery?: Record<string, unknown>
  recorded?: Bot.RecordDelegationInput
  prompted?: unknown
}

function harness(captured: Captured, targetBusy = false) {
  const bots = {
    get: (id: Bot.ID) =>
      Effect.sync(() => {
        if (id === chiefID) return chief
        if (id === researchID) return research
        throw new Bot.NotFoundError({ botID: id, message: `Bot not found: ${id}` })
      }),
    list: () => Effect.succeed([chief, research]),
    prompt: (id: Bot.ID, input: { text: string }) =>
      Effect.sync(() => {
        captured.prompted = { id, input }
        return {}
      }),
    recordDelegation: (input: Bot.RecordDelegationInput) =>
      Effect.sync(() => {
        captured.recorded = input
      }),
    reopenDelegation: () => Effect.void,
    settleDelegation: () => Effect.void,
    delegations: () => Effect.succeed([]),
  }

  const sessions = Layer.mock(Session.Service, {
    get: (id: SessionSchema.ID) =>
      Effect.sync(() => {
        if (id === parentID) return parent
        if (id === targetPinnedID) return targetPinned
        throw new Error(`unknown session ${id}`)
      }),
    create: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        captured.create = input
        return sessionInfo({
          id: input.id as SessionSchema.ID,
          parentID: input.parentID as SessionSchema.ID,
          metadata: input.metadata as Record<string, Schema.Json>,
        })
      }),
    prompt: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        captured.prompt = input
        return {} as never
      }),
    active: Effect.succeed(new Set<SessionSchema.ID>(targetBusy ? [targetPinnedID] : [])),
    messages: () => Effect.succeed([]),
    revert: {} as never,
  })

  const jobs = Layer.mock(Job.Service, {
    get: () => Effect.succeed(undefined),
  })

  const subagents = Layer.mock(SubagentJob.Service, {
    start: (recovery: Record<string, unknown>) =>
      Effect.sync(() => {
        captured.recovery = recovery
        return {} as Job.Info
      }),
  })

  return { bots, sessions, jobs, subagents }
}

const it = testEffect(AppNodeBuilder.build(Tool.node, toolNodeReplacements()))

const setup = (captured: Captured, targetBusy = false) =>
  Effect.gen(function* () {
    const fake = harness(captured, targetBusy)
    yield* registerToolPlugin(DelegateTools.Plugin, { event: { subscribe: () => Stream.never } }).pipe(
      Effect.provide(permissionLayer({ assert: () => Effect.void, assertNotDenied: () => Effect.void })),
      Effect.provideService(Bot.Service, fake.bots as unknown as Bot.Interface),
      Effect.provide(fake.sessions),
      Effect.provide(fake.jobs),
      Effect.provide(fake.subagents),
    )
    return yield* Tool.Service
  })

describe("delegationError guard", () => {
  it.effect("enforces depth, cycles, paused, and self-delegation", () =>
    Effect.sync(() => {
      const paused = botInfo({ id: researchID, name: "Research", sessionID: targetPinnedID, status: "paused" })
      expect(DelegateTools.delegationError({ callerBotID: chiefID, chain: [], target: chief })).toContain("itself")
      // Pinned Chief (empty chain) → Research at depth 1 is hop 1: allowed.
      expect(DelegateTools.delegationError({ callerBotID: chiefID, chain: [], target: research })).toBeUndefined()
      // A session whose chain already contains Research delegating to Research again is a cycle.
      expect(DelegateTools.delegationError({ callerBotID: chiefID, chain: [researchID], target: research })).toContain("cycle")
      expect(DelegateTools.delegationError({ callerBotID: chiefID, chain: [], target: paused })).toContain("paused")
      // A caller already one hop deep (chain length 1) delegating to a depth-1 bot would be hop 2: rejected.
      expect(DelegateTools.delegationError({ callerBotID: chiefID, chain: ["bot_x"], target: research })).toContain("depth")
    }),
  )
})

describe("DelegateTools", () => {
  it.effect("delegate creates a bot-delegation child under the target and records it", () =>
    Effect.gen(function* () {
      const captured: Captured = {}
      const registry = yield* setup(captured)
      const result = yield* executeTool(registry, {
        sessionID: parentID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-delegate-1",
          name: "delegate",
          input: { bot: researchID, description: "Compare pricing", prompt: "Compare A, B and C" },
        },
      })

      expect(result.status).toBe("completed")
      expect(String(captured.create?.parentID)).toBe(String(targetPinnedID))
      expect(captured.create?.agent).toBe("bot")
      const metadata = captured.create?.metadata as { botID?: string; delegate?: { fromBotID?: string; chain?: string[] } }
      expect(metadata.botID).toBe(researchID)
      expect(metadata.delegate?.fromBotID).toBe(chiefID)
      expect(metadata.delegate?.chain).toEqual([researchID])
      expect(String(captured.prompt?.text)).toContain("Compare A, B and C")
      expect(captured.recovery?.parentSessionID).toBe(parentID)
      expect(captured.recovery?.toBotID).toBe(researchID)
      expect(captured.recorded?.toBotID).toBe(researchID)
      expect(captured.recorded?.description).toBe("Compare pricing")
    }),
  )

  it.effect("queues a delegation until the target bot's pinned conversation is idle", () =>
    Effect.gen(function* () {
      const captured: Captured = {}
      const registry = yield* setup(captured, true)
      const result = yield* executeTool(registry, {
        sessionID: parentID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-delegate-busy",
          name: "delegate",
          input: { bot: researchID, description: "Compare pricing", prompt: "Compare A, B and C" },
        },
      })

      expect(result.status).toBe("completed")
      expect(captured.prompt?.resume).toBe(false)
      expect(captured.recovery?.waitForSessionID).toBe(targetPinnedID)
      expect(captured.recovery?.childSessionID).toBe(captured.create?.id)
    }),
  )

  it.effect("message_agent delivers into the target bot's pinned conversation", () =>
    Effect.gen(function* () {
      const captured: Captured = {}
      const registry = yield* setup(captured)
      const result = yield* executeTool(registry, {
        sessionID: parentID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-message-1",
          name: "message_agent",
          input: { bot: researchID, message: "Use the new pricing page." },
        },
      })

      expect(result.status).toBe("completed")
      expect(captured.prompted).toEqual({ id: researchID, input: { text: "Use the new pricing page.", delivery: "steer" } })
    }),
  )

  it.effect("delegate rejects self-delegation", () =>
    Effect.gen(function* () {
      const captured: Captured = {}
      const registry = yield* setup(captured)
      const result = yield* executeTool(registry, {
        sessionID: parentID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-delegate-self",
          name: "delegate",
          input: { bot: chiefID, description: "Loop", prompt: "do it" },
        },
      })

      expect(result.status).toBe("error")
      expect(captured.create).toBeUndefined()
    }),
  )
})
