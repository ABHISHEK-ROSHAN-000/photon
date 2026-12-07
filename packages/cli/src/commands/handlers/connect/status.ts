import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "../routines/client"

const handler = Effect.fn("cli.connect.status")(function* (input: Runtime.Input<typeof Commands.commands.connect.commands.status>) {
  const client = yield* makeClient()
  const raw = Option.getOrUndefined(input.provider) ?? "google"
  if (raw !== "google") return yield* Effect.fail(new Error(`Unknown connector provider: ${raw}. Available: google`))
  const provider = raw
  const status = yield* call((signal) => client.experimental.connector.status({ provider }, { signal }))
  print(`provider: ${status.provider}`)
  print(`state: ${status.state}`)
  if (status.account) print(`account: ${status.account}`)
  if (status.connectedAt) print(`connectedAt: ${new Date(status.connectedAt).toISOString()}`)
  if (status.error) print(`error: ${status.error}`)
})

export default Runtime.handler(Commands.commands.connect.commands.status, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
