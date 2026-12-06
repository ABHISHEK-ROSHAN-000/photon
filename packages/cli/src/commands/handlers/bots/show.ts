import { Bot } from "@opencode/schema/bot"
import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.bots.show")(function* (input: Runtime.Input<typeof Commands.commands.bots.commands.show>) {
  const client = yield* makeClient()
  const bot = yield* call((signal) => client.experimental.bot.get({ botID: Bot.ID.make(input.botID) }, { signal }))
  print(JSON.stringify(bot, null, 2))
})

export default Runtime.handler(Commands.commands.bots.commands.show, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
