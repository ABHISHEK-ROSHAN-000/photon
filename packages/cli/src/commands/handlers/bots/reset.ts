import { Bot } from "@opencode/schema/bot"
import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.bots.reset")(function* (
  input: Runtime.Input<typeof Commands.commands.bots.commands.reset>,
) {
  const client = yield* makeClient()
  const bot = yield* call((signal) =>
    client.experimental.bot.reset({ botID: Bot.ID.make(input.botID) }, { signal }),
  )
  print(`${bot.id}\t${bot.sessionID}`)
})

export default Runtime.handler(Commands.commands.bots.commands.reset, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
