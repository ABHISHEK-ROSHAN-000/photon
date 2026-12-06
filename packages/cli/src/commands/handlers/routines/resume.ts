import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.routines.resume")(function* (input: Runtime.Input<typeof Commands.commands.routines.commands.resume>) {
  const client = yield* makeClient()
  const row = yield* call((signal) =>
    client.experimental.automation.resume({ automationID: input.automationID }, { signal }),
  )
  print(`${row.id}\t${row.name}\t${row.status}`)
})

export default Runtime.handler(Commands.commands.routines.commands.resume, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
