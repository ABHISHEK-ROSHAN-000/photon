import { parseScheduleText } from "@opencode/schema/automation"
import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.routines.edit")(function* (input: Runtime.Input<typeof Commands.commands.routines.commands.edit>) {
  const client = yield* makeClient()
  const schedule = Option.getOrUndefined(input.schedule)
  const parsed = schedule === undefined ? undefined : parseScheduleText(schedule, Date.now())
  const trigger = parsed && parsed.type !== "event" ? parsed : undefined
  if (schedule !== undefined && trigger === undefined) {
    report(new Error(`Could not parse schedule "${schedule}". Use forms like "every monday 9am" or "in 30m".`))
    return
  }
  const row = yield* call((signal) =>
    client.experimental.automation.update(
      {
        automationID: input.automationID,
        name: Option.getOrUndefined(input.name),
        prompt: Option.getOrUndefined(input.prompt),
        trigger,
      },
      { signal },
    ),
  )
  print(`${row.id}\t${row.name}\t${row.status}`)
})

export default Runtime.handler(Commands.commands.routines.commands.edit, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
