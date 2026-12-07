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

const CLIENT_JSON = JSON.stringify({ installed: { client_id: "cid", client_secret: "csecret" } })

it.live("serves connector status, connect, cancel, health, and disconnect without leaking secrets", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped("opencode-connector-api-")).path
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
      const initial = await api.experimental.connector.status({ provider: "google" })
      expect(initial).toMatchObject({ provider: "google", state: "disconnected" })

      const health = await api.experimental.connector.health({ provider: "google" })
      expect(health).toMatchObject({ provider: "google", ok: false })

      await expect(api.experimental.connector.connect({ provider: "google" })).rejects.toThrow()

      const begun = await api.experimental.connector.connect({ provider: "google", clientJson: CLIENT_JSON })
      const url = new URL(begun.authUrl)
      expect(url.searchParams.get("client_id")).toBe("cid")
      expect(begun.authUrl).not.toContain("csecret")

      expect((await api.experimental.connector.status({ provider: "google" })).state).toBe("connecting")

      await api.experimental.connector.cancel({ provider: "google" })
      expect((await api.experimental.connector.status({ provider: "google" })).state).toBe("disconnected")

      await api.experimental.connector.disconnect({ provider: "google" })
      expect((await api.experimental.connector.status({ provider: "google" })).state).toBe("disconnected")

      const vault = await api.experimental.vault.list()
      expect(vault.filter((entry) => entry.provider === "google")).toEqual([])
    })
  }),
)
