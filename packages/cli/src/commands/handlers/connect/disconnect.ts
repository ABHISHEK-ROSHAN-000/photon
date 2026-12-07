import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "../routines/client"

const handler = Effect.fn("cli.connect.disconnect")(function* (
  input: Runtime.Input<typeof Commands.commands.connect.commands.disconnect>,
) {
  const client = yield* makeClient()
  const raw = Option.getOrUndefined(input.provider) ?? "google"
  if (raw !== "google") return yield* Effect.fail(new Error(`Unknown connector provider: ${raw}. Available: google`))
  const provider = raw
  yield* call((signal) => client.experimental.connector.disconnect({ provider }, { signal }))
  print(`Disconnected ${provider}: grant revoked and stored secrets deleted.`)
})

export default Runtime.handler(Commands.commands.connect.commands.disconnect, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
