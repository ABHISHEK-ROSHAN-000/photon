import { Cause, Effect } from "effect"
import { Logging } from "@opencode/util/observability/logging"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { OPENCODE_CHANNEL } from "../../../version"
import * as fs from "node:fs/promises"

const handler = Effect.fn("cli.service.logs")(function* (input: Runtime.Input<typeof Commands.commands.service.commands.logs>) {
  const candidates = [Logging.file(true, OPENCODE_CHANNEL), Logging.file(false)]
  let text: string | undefined
  let used = candidates[0]

  for (const candidate of candidates) {
    const content = yield* Effect.promise(() => fs.readFile(candidate, "utf8").catch(() => undefined))
    if (content !== undefined) {
      text = content
      used = candidate
      break
    }
  }

  if (text === undefined) throw new Error(`No log file found (looked in ${candidates.join(", ")})`)

  const lines = text.split("\n")
  const tail = input.lines > 0 ? lines.slice(-input.lines) : lines
  process.stdout.write(`# ${used}\n` + tail.join("\n") + (text.endsWith("\n") ? "" : "\n"))
})

export default Runtime.handler(Commands.commands.service.commands.logs, (input) =>
  handler(input).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        const error = Cause.squash(cause)
        process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n")
        process.exitCode = 1
      }),
    ),
  ),
)
