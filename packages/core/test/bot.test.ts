import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import { eq } from "drizzle-orm"
import { Effect, Layer, Schema } from "effect"
import { Agent } from "@opencode/core/agent"
import { App } from "@opencode/core/app"
import { Bot } from "@opencode/core/bot"
import { Bus } from "@opencode/core/bus"
import { CodeModeSnapshotFile } from "@opencode/core/codemode/snapshot-file"
import { CodeModeSnapshots } from "@opencode/core/codemode/snapshots"
import { Config } from "@opencode/core/config"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Environment } from "@opencode/core/environment/index"
import { FileSystem } from "@opencode/core/filesystem"
import { Flag } from "@opencode/core/flag"
import { Image } from "@opencode/core/image"
import { Instance } from "@opencode/core/instance/service"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import type { LocationServices } from "@opencode/core/location-services"
import { Machines } from "@opencode/core/machine/machines"
import { Permission } from "@opencode/core/permission"
import { PermissionSaved } from "@opencode/core/permission/saved"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Project } from "@opencode/core/project"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionStore } from "@opencode/core/session/store"
import { SessionTable } from "@opencode/core/session/sql"
import { Skill } from "@opencode/core/skill"
import { Tool } from "@opencode/core/tool"
import { McpTool } from "@opencode/core/tool/mcp"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { makeLocationServiceMap } from "./fixture/location-service-map"
import { imagePassthrough } from "./lib/image"
import { it as effectIt, testEffect } from "./lib/effect"
import { AbsolutePath } from "@opencode/core/schema"

const wakes: Session.ID[] = []
const executionCalls: string[] = []
const execution = Layer.succeed(
  SessionExecution.Service,
  SessionExecution.Service.of({
    active: Effect.sync(() => new Set()),
    isActive: () => Effect.succeed(false),
    resume: () => Effect.void,
    interrupt: (sessionID) =>
      Effect.sync(() => {
        executionCalls.push(`interrupt:${sessionID}`)
        return true
      }),
    wake: (sessionID) =>
      Effect.sync(() => {
        wakes.push(sessionID)
      }),
    awaitIdle: (sessionID) =>
      Effect.sync(() => {
        executionCalls.push(`awaitIdle:${sessionID}`)
      }),
  }),
)

const configureBotAgent = Layer.effectDiscard(
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    yield* agents.transform((editor) => {
      editor.update(Agent.ID.make("bot"), (agent) => {
        agent.mode = "primary"
      })
    })
  }),
)

const localEnvironment = Layer.succeed(
  Environment.Service,
  Environment.make(Environment.localID, Environment.makeMemoryDriver(), { local: true }),
)

const locations = makeGlobalNode({
  service: LocationServiceMap.Service,
  layer: Layer.effect(
    LocationServiceMap.Service,
    Effect.gen(function* () {
      const app = yield* App.Service
      const bus = yield* Bus.Service
      const store = yield* SessionStore.Service
      const saved = yield* PermissionSaved.Service
      const projects = yield* Project.Service
      return yield* makeLocationServiceMap(
        (ref: Location.Ref): Layer.Layer<LocationServices, FileSystem.DirectoryNotFoundError> => {
          const locationLayer = Layer.effect(
            Location.Service,
            Effect.map(projects.resolve(ref.directory, { persist: false }), (project) => ({ ...ref, project })),
          )
          // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
          return Layer.mergeAll(
            configureBotAgent.pipe(
              Layer.provideMerge(
                LayerNode.compile(
                  LayerNode.group([
                    App.node,
                    Config.node,
                    Flag.node,
                    Location.node,
                    PluginHooks.node,
                    Skill.node,
                    Tool.node,
                    Agent.node,
                    Permission.node,
                  ]),
                  {
                    replacements: [
                      App.node.replace(Layer.succeed(App.Service, app)),
                      Bus.node.replace(Layer.succeed(Bus.Service, bus)),
                      Config.node.replace(Config.testLayer([])),
                      Environment.node.replace(localEnvironment),
                      Machines.node.mock({ caseInsensitive: () => undefined }),
                      SessionStore.node.replace(Layer.succeed(SessionStore.Service, store)),
                      PermissionSaved.node.replace(Layer.succeed(PermissionSaved.Service, saved)),
                      Location.node.replace(locationLayer),
                      Image.node.replace(imagePassthrough),
                      CodeModeSnapshotFile.node.replace(CodeModeSnapshots.memoryLayer),
                    ],
                  },
                ),
              ),
            ),
            Layer.mock(McpTool.Service, { flush: Effect.void }),
            Layer.mock(Plugin.Service, { awaitActivation: Effect.void }),
          ).pipe(Layer.fresh) as unknown as Layer.Layer<LocationServices, FileSystem.DirectoryNotFoundError>
        },
      )
    }),
  ),
  deps: [App.node, Bus.node, SessionStore.node, PermissionSaved.node, Project.node],
})

const layer = AppNodeBuilder.build(
  LayerNode.group([
    Database.node,
    Bus.node,
    SessionProjector.node,
    SessionStore.node,
    SessionInbox.node,
    Session.node,
    Bot.node,
    Instance.node,
    LocationServiceMap.node,
  ]),
  [
    Bus.node.replace(Bus.configured({ persist: true })),
    SessionExecution.node.replace(execution),
    LocationServiceMap.node.replace(locations),
  ],
)

const it = testEffect(layer)

const setup = Effect.fnUntraced(function* () {
  wakes.length = 0
  executionCalls.length = 0
  return yield* Bot.Service
})

describe("Bot service", () => {
  it.effect("creates a bot with a workspace, config, and pinned session; first bot is primary", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const bot = yield* bots.create({ name: "Chief", persona: "You lead." })
      expect(bot.primary).toBe(true)
      expect(bot.sessionID).toBeDefined()
      expect(bot.toolPreset).toBe("standard")
      expect(bot.delegationDepth).toBe(1)
      expect(bot.workspace).toContain("agents")

      const agents = JSON.parse(
        yield* Effect.promise(() => fs.readFile(`${bot.workspace}/opencode.json`, "utf8")),
      ) as { agents: Record<string, { name?: string; system?: string; tools?: string[] }> }
      expect(agents.agents.bot.name).toBe("Chief")
      expect(agents.agents.bot.system).toBe("You lead.")
      expect(agents.agents.bot.tools).toBeUndefined()
      const instructions = yield* Effect.promise(() => fs.readFile(`${bot.workspace}/AGENTS.md`, "utf8"))
      expect(instructions).toContain("Chief")

      const second = yield* bots.create({ name: "Research", toolPreset: "reader" })
      expect(second.primary).toBe(false)
      const readerConfig = JSON.parse(
        yield* Effect.promise(() => fs.readFile(`${second.workspace}/opencode.json`, "utf8")),
      ) as { agents: Record<string, { tools?: string[] }> }
      expect(readerConfig.agents.bot.tools).toEqual([...Bot.READER_TOOLS])

      const listed = yield* bots.list()
      expect(listed.map((entry) => entry.id)).toEqual([bot.id, second.id])
    }),
  )

  it.effect("clears the bot description and persona when updated with empty strings", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const bot = yield* bots.create({ name: "Editable", description: "Old description", persona: "Old persona" })

      const updated = yield* bots.update(bot.id, { description: "", persona: "" })
      expect(updated.description).toBeUndefined()
      expect(updated.persona).toBeUndefined()

      const config = JSON.parse(
        yield* Effect.promise(() => fs.readFile(`${bot.workspace}/opencode.json`, "utf8")),
      ) as { agents: Record<string, { description?: string; system?: string }> }
      expect(config.agents.bot.description).toBe("Editable")
      expect(config.agents.bot.system).toBeUndefined()
      expect(yield* Effect.promise(() => fs.readFile(`${bot.workspace}/AGENTS.md`, "utf8"))).not.toContain("Old persona")
    }),
  )

  it.effect("delegation records roundtrip through running, settled, and reopened states", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const chief = yield* bots.create({ name: "Chief" })
      const research = yield* bots.create({ name: "Research", toolPreset: "reader" })
      const childID = Session.ID.make("ses_del_recordtest1234")

      yield* bots.recordDelegation({
        id: childID,
        fromBotID: chief.id,
        toBotID: research.id,
        description: "Compare pricing",
        prompt: "Compare A, B, C",
      })
      const running = yield* bots.delegations(chief.id)
      expect(running).toHaveLength(1)
      expect(running[0]).toMatchObject({
        id: childID,
        fromBotID: chief.id,
        toBotID: research.id,
        description: "Compare pricing",
        prompt: "Compare A, B, C",
        status: "running",
      })
      // Visible from the receiving bot too, and only from involved bots.
      expect(yield* bots.delegations(research.id)).toHaveLength(1)

      yield* bots.settleDelegation(childID, { status: "completed", output: "A is cheapest" })
      const settled = yield* bots.delegations(chief.id)
      expect(settled[0]).toMatchObject({ status: "completed", output: "A is cheapest" })
      expect(settled[0]?.time.completed).toBeDefined()

      yield* bots.reopenDelegation(childID)
      expect(yield* bots.delegations(chief.id)).toMatchObject([{ status: "running" }])

      yield* bots.settleDelegation(childID, { status: "error", error: "boom" })
      expect(yield* bots.delegations(research.id)).toMatchObject([{ status: "error", error: "boom" }])
    }),
  )

  it.effect("prompt admits to the pinned session and wakes it; reset archives and repoints", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const sessions = yield* Session.Service
      const bot = yield* bots.create({ name: "Chief" })

      const admitted = yield* bots.prompt(bot.id, { text: "Hello chief" })
      expect(admitted.sessionID).toBe(bot.sessionID)
      expect(wakes).toEqual([bot.sessionID])
      const pending = yield* bots.pending(bot.id)
      expect(pending).toHaveLength(1)

      executionCalls.length = 0
      const reset = yield* bots.reset(bot.id)
      expect(executionCalls).toEqual([`interrupt:${bot.sessionID}`, `awaitIdle:${bot.sessionID}`])
      expect(reset.sessionID).not.toBe(bot.sessionID)
      expect(yield* bots.isPinnedSession(bot.sessionID)).toBe(false)
      expect(yield* bots.isPinnedSession(reset.sessionID)).toBe(true)
      const archived = yield* sessions.get(bot.sessionID)
      expect(archived.time.archived).toBeDefined()
      expect(yield* bots.pending(bot.id)).toHaveLength(0)

      yield* bots.prompt(bot.id, { text: "Fresh start" })
      expect(yield* bots.pending(bot.id)).toHaveLength(1)
    }),
  )

  it.effect("switchAgent cannot move a bot session off the bot agent", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const sessions = yield* Session.Service
      const bot = yield* bots.create({ name: "Pinned", toolPreset: "reader" })
      expect((yield* sessions.get(bot.sessionID)).agent).toBe(Agent.ID.make("bot"))

      yield* sessions.switchAgent({ sessionID: bot.sessionID, agent: Agent.ID.make("build") })
      expect((yield* sessions.get(bot.sessionID)).agent).toBe(Agent.ID.make("bot"))

      const plain = yield* sessions.create({
        location: Location.Ref.make({ directory: AbsolutePath.make(bot.workspace) }),
        agent: Agent.ID.make("plan"),
      })
      yield* sessions.switchAgent({ sessionID: plain.id, agent: Agent.ID.make("build") })
      expect((yield* sessions.get(plain.id)).agent).toBe(Agent.ID.make("build"))
    }),
  )

  it.effect("setPrimary keeps exactly one primary and primary removal needs a replacement", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const first = yield* bots.create({ name: "One", primary: false })
      expect(first.primary).toBe(true)
      const second = yield* bots.create({ name: "Two" })

      const failed = yield* bots.remove(first.id).pipe(Effect.flip)
      expect(failed).toBeInstanceOf(Bot.InvalidError)

      yield* bots.setPrimary(second.id)
      const listed = yield* bots.list()
      expect(listed.filter((bot) => bot.primary).map((bot) => bot.id)).toEqual([second.id])

      yield* bots.remove(second.id, first.id)
      const after = yield* bots.list()
      expect(after.map((bot) => bot.id)).toEqual([first.id])
      expect(after[0]?.primary).toBe(true)

      const third = yield* bots.create({ name: "Three", primary: true })
      expect((yield* bots.list()).filter((bot) => bot.primary).map((bot) => bot.id)).toEqual([third.id])
    }),
  )

  it.effect("purging a reset deletes only the current conversation and retains earlier Bot history", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const sessions = yield* Session.Service
      const bot = yield* bots.create({ name: "Purged" })
      const firstReset = yield* bots.reset(bot.id)
      const currentSessionID = firstReset.sessionID

      const purgedReset = yield* bots.reset(bot.id, { purge: true })
      expect(purgedReset.sessionID).not.toBe(currentSessionID)
      expect(yield* sessions.get(currentSessionID).pipe(Effect.option)).toMatchObject({ _tag: "None" })
      expect((yield* bots.history(bot.id)).map((session) => session.id)).toEqual([bot.sessionID])
      expect(yield* sessions.get(purgedReset.sessionID).pipe(Effect.option)).toMatchObject({ _tag: "Some" })
    }),
  )

  it.effect("two bots stay isolated across prompts and resets", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const a = yield* bots.create({ name: "Alpha" })
      const b = yield* bots.create({ name: "Beta" })
      yield* bots.prompt(a.id, { text: "for alpha" })
      expect(yield* bots.pending(a.id)).toHaveLength(1)
      expect(yield* bots.pending(b.id)).toHaveLength(0)
      yield* bots.prompt(b.id, { text: "for beta" })
      const resetB = yield* bots.reset(b.id)
      expect(resetB.sessionID).not.toBe(b.sessionID)
      expect((yield* bots.get(a.id)).sessionID).toBe(a.sessionID)
    }),
  )

  it.effect("roster carries activity and preview; history lists archived conversations", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const bot = yield* bots.create({ name: "Rostered" })
      yield* bots.prompt(bot.id, { text: "Roster preview text" })
      const roster = yield* bots.roster()
      const entry = roster.find((item) => item.id === bot.id)
      expect(entry?.lastPreview).toBe("Roster preview text")
      expect(entry?.lastActivityAt).toBeDefined()
      expect(entry?.running).toBe(false)

      yield* bots.reset(bot.id)
      const history = yield* bots.history(bot.id)
      expect(history.map((session) => session.id)).toEqual([bot.sessionID])
      expect(history[0]?.time.archived).toBeDefined()

      const fresh = (yield* bots.roster()).find((item) => item.id === bot.id)
      expect(fresh?.lastPreview).toBeUndefined()
    }),
  )

  it.live("purge removes archived sessions past the retention window and keeps recent ones", () =>
    Effect.gen(function* () {
      const bots = yield* setup()
      const sessions = yield* Session.Service
      const bot = yield* bots.create({ name: "Keeper" })
      const reset = yield* bots.reset(bot.id)
      const archivedID = bot.sessionID
      expect(reset.sessionID).not.toBe(archivedID)

      // Recently archived: purge keeps it.
      yield* bots.purgeArchived()
      expect(yield* sessions.get(archivedID).pipe(Effect.option)).toMatchObject({ _tag: "Some" })

      const db = (yield* Database.Service).db
      yield* db
        .update(SessionTable)
        .set({ time_archived: Date.now() - 31 * 24 * 60 * 60 * 1000 })
        .where(eq(SessionTable.id, archivedID))
        .run()
        .pipe(Effect.orDie)

      yield* bots.purgeArchived()
      expect(yield* sessions.get(archivedID).pipe(Effect.option)).toMatchObject({ _tag: "None" })
      expect((yield* bots.get(bot.id)).sessionID).toBe(reset.sessionID)
    }),
  )
})

describe("Bot tool allowlist", () => {
  const toolNode = AppNodeBuilder.build(Tool.node, [
    Location.node.replace(Location.boundNode({ directory: AbsolutePath.make("/project") })),
  ])

  effectIt.effect("snapshot materializes only allowed tools; execute needs its own allow entry", () =>
    Effect.gen(function* () {
      const tools = yield* Tool.Service
      yield* tools.transform((editor) => {
        for (const name of ["read_file", "gmail_send", "write_file"])
          editor.add({
            name,
            description: `${name} tool`,
            input: Schema.Struct({}),
            output: Schema.String,
            execute: () => Effect.succeed({ output: "ok" }),
          })
      })

      const reader = yield* tools.snapshot(undefined, { tools: { allow: new Set(["read_file"]) } })
      expect(reader.definitions.map((tool) => tool.name)).toEqual(["read_file"])
      expect(reader.codeModeCatalog).toBeUndefined()

      const withExecute = yield* tools.snapshot(undefined, {
        tools: { allow: new Set(["read_file", "execute"]) },
      })
      expect(withExecute.definitions.map((tool) => tool.name)).toEqual(["execute"])
      expect(withExecute.codeModeCatalog?.tools.map((tool) => tool.name)).toEqual(["read_file"])
      expect(JSON.stringify(withExecute.codeModeCatalog)).not.toContain("gmail_send")
      expect(JSON.stringify(withExecute.codeModeCatalog)).not.toContain("write_file")
    }).pipe(Effect.scoped, Effect.provide(toolNode)),
  )
})
