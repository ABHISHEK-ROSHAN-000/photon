import { Automation, parseScheduleText } from "@opencode/schema/automation"
import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report, updateWithClearLimits } from "./client"

const handler = Effect.fn("cli.routines.edit")(function* (input: Runtime.Input<typeof Commands.commands.routines.commands.edit>) {
  const schedule = Option.getOrUndefined(input.schedule)
  const parsed = schedule === undefined ? undefined : parseScheduleText(schedule, Date.now())
  const trigger: Exclude<Automation.Trigger, { readonly type: "event" }> | undefined =
    parsed && parsed.type !== "event" ? parsed : undefined
  if (schedule !== undefined && trigger === undefined) {
    report(new Error(`Could not parse schedule "${schedule}". Use forms like "every monday 9am" or "in 30m".`))
    return
  }
  const maxSteps = Option.getOrUndefined(input.maxSteps)
  const maxDurationMs = Option.getOrUndefined(input.maxDurationMs)
  const repeat = Option.getOrUndefined(input.repeat)
  if (input.clearLimits && (maxSteps !== undefined || maxDurationMs !== undefined)) {
    report(new Error("--clear-limits cannot be combined with --max-steps or --max-duration-ms."))
    return
  }
  if (input.clearRepeat && repeat !== undefined) {
    report(new Error("--clear-repeat cannot be combined with --repeat."))
    return
  }
  if (
    [maxSteps, maxDurationMs].some((value) => value !== undefined && value < 0) ||
    repeat !== undefined && repeat < 1
  ) {
    report(new Error("Routine limits must be non-negative integers and repeat must be at least 1."))
    return
  }
  const limits =
    maxSteps === undefined && maxDurationMs === undefined
      ? undefined
      : {
          ...(maxSteps === undefined ? {} : { maxSteps }),
          ...(maxDurationMs === undefined ? {} : { maxDurationMs }),
        }
  const update: Automation.UpdateInput = {
    name: Option.getOrUndefined(input.name),
    prompt: Option.getOrUndefined(input.prompt),
    trigger,
    whenBusy: Option.getOrUndefined(input.whenBusy),
    report: Option.getOrUndefined(input.report),
    ...(input.clearRepeat ? { repeat: null } : repeat === undefined ? {} : { repeat }),
    ...(limits === undefined ? {} : { limits }),
    ...(input.clearLimits ? { clearLimits: true } : {}),
  }
  const row = input.clearLimits
    ? yield* updateWithClearLimits(input.automationID, update)
    : yield* Effect.gen(function* () {
        const client = yield* makeClient()
        const generatedUpdate = {
          automationID: input.automationID,
          name: update.name,
          trigger,
          prompt: update.prompt,
          whenBusy: update.whenBusy,
          report: update.report,
          repeat: update.repeat,
          limits: update.limits,
        }
        return yield* call((signal) =>
          client.experimental.automation.update(generatedUpdate, { signal }),
        )
      })
  print(`${row.id}\t${row.name}\t${row.status}`)
})

export default Runtime.handler(Commands.commands.routines.commands.edit, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
