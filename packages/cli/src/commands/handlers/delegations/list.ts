import { Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "../routines/client"

const handler = Effect.fn("cli.delegations.list")(function* (input: Runtime.Input<typeof Commands.commands.delegations>) {
  const client = yield* makeClient()
  const rows = yield* call((signal) => client.experimental.bot.delegations({ botID: input.botID }, { signal }))

  if (rows.length === 0) {
    print("No delegations yet.")
    return
  }

  for (const row of rows) {
    const direction = row.fromBotID === input.botID ? `to ${row.toBotID}` : `from ${row.fromBotID}`
    const when = new Date(row.time.created).toISOString()
    print(`[${row.status}] ${row.description} (${direction}, ${when})`)
    if (row.output) print(`  result: ${row.output.replace(/\s+/g, " ").slice(0, 200)}`)
    if (row.error) print(`  error: ${row.error}`)
  }
})

export default Runtime.handler(Commands.commands.delegations, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
