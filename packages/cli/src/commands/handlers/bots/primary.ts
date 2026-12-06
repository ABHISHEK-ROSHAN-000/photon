import { Bot } from "@opencode/schema/bot"
import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.bots.primary")(function* (
  input: Runtime.Input<typeof Commands.commands.bots.commands.primary>,
) {
  const client = yield* makeClient()
  const botID = Option.getOrUndefined(input.botID)
  if (botID !== undefined) {
    const bot = yield* call((signal) =>
      client.experimental.bot.setPrimary({ botID: Bot.ID.make(botID) }, { signal }),
    )
    return print(bot.id)
  }
  const bots = yield* call((signal) => client.experimental.bot.list({ signal }))
  const primary = bots.find((bot) => bot.primary)
  print(primary ? primary.id : "none")
})

export default Runtime.handler(Commands.commands.bots.commands.primary, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
