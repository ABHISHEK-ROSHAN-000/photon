import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.routines.list")(function* (input: Runtime.Input<typeof Commands.commands.routines.commands.list>) {
  const client = yield* makeClient()
  const botID = Option.getOrUndefined(input.botID)
  const rows = yield* call((signal) =>
    client.experimental.automation.list(botID ? { botID } : undefined, { signal }),
  )
  if (input.format === "json") return print(JSON.stringify(rows, null, 2))
  for (const row of rows)
    print(
      [
        row.id,
        row.name,
        row.botID ?? "",
        row.status,
        row.trigger.type,
        row.nextDueAt ? new Date(row.nextDueAt).toLocaleString() : "",
        row.lastOutcome ?? "",
      ]
        .filter(Boolean)
        .join("\t"),
    )
})

export default Runtime.handler(Commands.commands.routines.commands.list, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
