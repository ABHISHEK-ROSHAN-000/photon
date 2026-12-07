import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "../routines/client"

const handler = Effect.fn("cli.memory.list")(function* (input: Runtime.Input<typeof Commands.commands.memory.commands.list>) {
  const client = yield* makeClient()
  const botID = Option.getOrUndefined(input.botID)
  const files = yield* call((signal) => client.experimental.memory.list(botID ? { botID } : undefined, { signal }))

  for (const file of files) {
    print(`${file.scope}${file.botID ? ` (${file.botID})` : ""} — ${file.chars}/${file.limit} chars — ${file.path}`)
    for (const entry of file.entries) print(`  - ${entry}`)
  }
})

export default Runtime.handler(Commands.commands.memory.commands.list, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
