import { Bot } from "@opencode/schema/bot"
import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.bots.remove")(function* (
  input: Runtime.Input<typeof Commands.commands.bots.commands.remove>,
) {
  const client = yield* makeClient()
  const replacement = Option.getOrUndefined(input.replacement)
  yield* call((signal) =>
    client.experimental.bot.remove(
      {
        botID: Bot.ID.make(input.botID),
        ...(replacement === undefined ? {} : { replacementID: Bot.ID.make(replacement) }),
      },
      { signal },
    ),
  )
  print(input.botID)
})

export default Runtime.handler(Commands.commands.bots.commands.remove, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
