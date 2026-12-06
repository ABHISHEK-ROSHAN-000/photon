import { Bot } from "@opencode/schema/bot"
import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.bots.prompt")(function* (
  input: Runtime.Input<typeof Commands.commands.bots.commands.prompt>,
) {
  const client = yield* makeClient()
  const prompt = yield* call((signal) =>
    client.experimental.bot.prompt({ botID: Bot.ID.make(input.botID), text: input.text }, { signal }),
  )
  print(prompt.id)
})

export default Runtime.handler(Commands.commands.bots.commands.prompt, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
