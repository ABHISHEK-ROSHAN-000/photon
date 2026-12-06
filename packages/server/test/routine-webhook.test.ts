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

it.live("fires a bot routine from its webhook with the bearer secret only", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped("opencode-routine-webhook-")).path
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
      const automation = await api.experimental.automation.create({
        name: "Morning brief",
        botID: bot.id,
        sessionID: bot.sessionID,
        trigger: { type: "every", every: "5 minutes" },
        action: { type: "prompt", prompt: "Collect updates.", to: { session: bot.sessionID } },
      })
      expect(automation.botID).toBe(bot.id)
      expect(automation.webhookSecret).toBeDefined()

      const listed = await api.experimental.automation.list({ botID: bot.id })
      expect(listed).toHaveLength(1)
      expect(listed[0]).not.toHaveProperty("webhookSecret")

      const url = `http://opencode.local/api/experimental/automation/${automation.id}/webhook`
      const wrong = await handler(
        new Request(url, { method: "POST", headers: { authorization: "Bearer wrong-secret" } }),
      )
      expect(wrong.status).toBe(400)

      const fired = await handler(
        new Request(url, { method: "POST", headers: { authorization: `Bearer ${automation.webhookSecret}` } }),
      )
      expect(fired.status).toBe(200)
      const body = (await fired.json()) as { data: { runCount: number } }
      expect(body.data.runCount).toBe(1)

      const runs = await api.experimental.automation.runs({ automationID: automation.id })
      expect(runs).toHaveLength(1)
      expect(runs[0]).toMatchObject({ runNumber: 1, outcome: "fired" })
    })
  }),
)
