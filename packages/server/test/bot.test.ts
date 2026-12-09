import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { OpenCode } from "@opencode/client"
import { Bot } from "@opencode/schema/bot"
import { Effect, Schema } from "effect"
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

it.live("manages bots through the experimental API", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped("opencode-bot-api-")).path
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
      expect(await api.experimental.bot.list()).toEqual([])

      const chief = await api.experimental.bot.create({ name: "Chief", persona: "You lead." })
      expect(chief).toMatchObject({ name: "Chief", primary: true, toolPreset: "standard" })
      expect(chief.sessionID).toBeDefined()

      const reader = await api.experimental.bot.create({ name: "Research", toolPreset: "reader" })
      expect(reader).toMatchObject({ name: "Research", primary: false, toolPreset: "reader" })
      expect(reader.sessionID).not.toBe(chief.sessionID)

      expect(await api.experimental.bot.list()).toHaveLength(2)
      expect(await api.experimental.bot.get({ botID: chief.id })).toMatchObject({ id: chief.id })
      await expect(api.experimental.bot.get({ botID: "bot_missing" })).rejects.toMatchObject({
        _tag: "BotNotFoundError",
      })
      expect(await api.experimental.bot.delegations({ botID: chief.id })).toEqual([])
      await expect(api.experimental.bot.delegations({ botID: "bot_missing" })).rejects.toMatchObject({
        _tag: "BotNotFoundError",
      })

      const reset = await api.experimental.bot.reset({ botID: chief.id, payload: null })
      expect(reset.sessionID).not.toBe(chief.sessionID)
      expect(reset.id).toBe(chief.id)

      const archive = await handler(
        new Request(`http://opencode.local/api/session/${reset.sessionID}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archived: true }),
        }),
      )
      expect(archive.status).toBe(400)
      const remove = await handler(new Request(`http://opencode.local/api/session/${reset.sessionID}`, { method: "DELETE" }))
      expect(remove.status).toBe(400)

      const purge = await handler(
        new Request(`http://opencode.local/api/experimental/bot/${chief.id}/reset`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ purge: true }),
        }),
      )
      expect(purge.status).toBe(200)
      const purged = Schema.decodeUnknownSync(Schema.Struct({ data: Bot.Info }))(await purge.json()).data
      expect(purged.sessionID).not.toBe(reset.sessionID)
      expect(await api.experimental.bot.history({ botID: chief.id })).toMatchObject([{ id: chief.sessionID }])
      await expect(api.session.get({ sessionID: reset.sessionID })).rejects.toMatchObject({ _tag: "SessionNotFoundError" })

      const madePrimary = await api.experimental.bot.setPrimary({ botID: reader.id })
      expect(madePrimary.primary).toBe(true)
      const listed = await api.experimental.bot.list()
      expect(listed.filter((bot) => bot.primary).map((bot) => bot.id)).toEqual([reader.id])

      await expect(api.experimental.bot.remove({ botID: reader.id })).rejects.toMatchObject({
        _tag: "InvalidRequestError",
      })
      await api.experimental.bot.remove({ botID: reader.id, replacementID: chief.id })
      expect(await api.experimental.bot.list()).toMatchObject([{ id: chief.id, primary: true }])

      await api.experimental.bot.remove({ botID: chief.id })
      expect(await api.experimental.bot.list()).toEqual([])
    })
  }),
)
