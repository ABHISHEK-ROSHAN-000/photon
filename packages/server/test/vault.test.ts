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

it.live("seals secrets over the experimental API without ever returning values", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped("opencode-vault-api-")).path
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
    const secret = "api-secret-value-that-must-not-leak"

    yield* Effect.promise(async () => {
      expect(await api.experimental.vault.list()).toEqual([])

      const entry = await api.experimental.vault.put({
        label: "Google refresh token",
        provider: "google",
        value: secret,
      })
      expect(entry).toMatchObject({ label: "Google refresh token", provider: "google" })
      expect(JSON.stringify(entry)).not.toContain(secret)

      const listed = await api.experimental.vault.list()
      expect(listed).toHaveLength(1)
      expect(JSON.stringify(listed)).not.toContain(secret)

      await api.experimental.vault.remove({ entryID: entry.id })
      expect(await api.experimental.vault.list()).toEqual([])
    })
  }),
)
