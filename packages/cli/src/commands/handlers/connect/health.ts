import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "../routines/client"

const handler = Effect.fn("cli.connect.health")(function* (input: Runtime.Input<typeof Commands.commands.connect.commands.health>) {
  const client = yield* makeClient()
  const raw = Option.getOrUndefined(input.provider) ?? "google"
  if (raw !== "google") return yield* Effect.fail(new Error(`Unknown connector provider: ${raw}. Available: google`))
  const provider = raw
  const health = yield* call((signal) => client.experimental.connector.health({ provider }, { signal }))
  print(`provider: ${health.provider}`)
  print(`ok: ${health.ok}`)
  if (health.account) print(`account: ${health.account}`)
  if (health.error) print(`error: ${health.error}`)
  if (!health.ok) process.exitCode = 1
})

export default Runtime.handler(Commands.commands.connect.commands.health, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
