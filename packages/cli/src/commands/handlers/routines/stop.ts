import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.routines.stop")(function* (input: Runtime.Input<typeof Commands.commands.routines.commands.stop>) {
  const client = yield* makeClient()
  const row = yield* call((signal) =>
    client.experimental.automation.stop({ automationID: input.automationID }, { signal }),
  )
  print(`${row.id}\t${row.name}\t${row.status}`)
})

export default Runtime.handler(Commands.commands.routines.commands.stop, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
