import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.bots.list")(function* (input: Runtime.Input<typeof Commands.commands.bots.commands.list>) {
  const client = yield* makeClient()
  const bots = yield* call((signal) => client.experimental.bot.list({ signal }))
  if (input.format === "json") return print(JSON.stringify(bots, null, 2))
  for (const bot of bots)
    print(
      [
        bot.id,
        bot.name,
        bot.toolPreset,
        bot.status,
        bot.primary ? "primary" : "",
        new Date(bot.time.updated).toLocaleString(),
      ]
        .filter(Boolean)
        .join("\t"),
    )
})

export default Runtime.handler(Commands.commands.bots.commands.list, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
