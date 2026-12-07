import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { OpenCode } from "@opencode/client"
import { Effect } from "effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

const client = (handler: (request: Request) => Promise<Response>) =>
  OpenCode.make({
    baseUrl: "http://opencode.local",
    fetch: Object.assign((input: string | URL | Request, init?: RequestInit) => handler(new Request(input, init)), {
      preconnect: fetch.preconnect,
    }),
  })

it.live("manages memory files through the experimental API", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped("opencode-memory-api-")).path
    const global = path.join(dir, "global")
    yield* Effect.promise(async () => {
      await fs.mkdir(global, { recursive: true })
      await fs.writeFile(path.join(global, "opencode.json"), JSON.stringify({}))
    })
    const handler = yield* ServerFetch.make({
      app: { version: "test" },
      database: { path: path.join(dir, "opencode.db") },
      config: { directory: global, project: true, claude: false },
      models: { fetch: false },
      fs: { filewatcher: false },
    })
    const api = client(handler)

    yield* Effect.promise(async () => {
      const bot = await api.experimental.bot.create({ name: "Chief", primary: true })

      const files = await api.experimental.memory.list({ botID: bot.id })
      expect(files.map((file) => file.scope)).toEqual(["global_profile", "bot_profile", "global_shared", "bot_memory"])

      const applied = await api.experimental.memory.apply({
        scope: "bot_memory",
        botID: bot.id,
        operations: [{ action: "add", text: "User prefers concise replies" }],
      })
      expect(applied.entries).toEqual(["User prefers concise replies"])
      expect(applied.path).toContain("MEMORY.md")

      const found = await api.experimental.memory.search({ botID: bot.id, query: "concise" })
      expect(found).toEqual([{ scope: "bot_memory", botID: bot.id, text: "User prefers concise replies" }])

      const patched = await api.experimental.memory.apply({
        scope: "bot_memory",
        botID: bot.id,
        operations: [{ action: "patch", oldText: "concise replies", content: "short replies, no filler" }],
      })
      expect(patched.entries).toEqual(["User prefers short replies, no filler"])

      await api.experimental.memory.apply({
        scope: "bot_memory",
        botID: bot.id,
        operations: [{ action: "remove", oldText: "short replies" }],
      })
      expect(await api.experimental.memory.search({ botID: bot.id, query: "replies" })).toEqual([])
    })
  }),
)
