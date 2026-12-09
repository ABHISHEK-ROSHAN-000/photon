import { Bot } from "@opencode/schema/bot"
import { Service } from "@opencode/client/effect/service"
import { Effect, Schema } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"
import { call, print, report } from "./client"

const handler = Effect.fn("cli.bots.reset")(function* (
  input: Runtime.Input<typeof Commands.commands.bots.commands.reset>,
) {
  const server = yield* ServerConnection.resolve()
  const baseUrl = new URL(server.endpoint.url)
  if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/"
  const url = new URL(`api/experimental/bot/${encodeURIComponent(Bot.ID.make(input.botID))}/reset`, baseUrl)
  const headers = new Headers(Service.headers(server.endpoint))
  headers.set("content-type", "application/json")
  const response = yield* call((signal) =>
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ purge: input.purge || undefined }),
      signal,
    }),
  )
  if (!response.ok) {
    const message = yield* Effect.promise(() => response.text())
    return yield* Effect.fail(new Error(message || `Bot reset failed: HTTP ${response.status}`))
  }
  const body: unknown = yield* Effect.promise(() => response.json())
  const result = yield* Schema.decodeUnknownEffect(Schema.Struct({ data: Bot.Info }))(body)
  print(`${result.data.id}\t${result.data.sessionID}`)
})

export default Runtime.handler(Commands.commands.bots.commands.reset, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
