import { Effect } from "effect"
import * as path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { verifyBackup } from "../../../services/backup"
import { report } from "./shared"

const handler = Effect.fn("cli.backup.verify")(function* (input: Runtime.Input<typeof Commands.commands.backup.commands.verify>) {
  const result = yield* Effect.promise(() => verifyBackup(path.resolve(input.path)))
  if (!result.ok) {
    for (const error of result.errors) process.stderr.write(error + "\n")
    process.exitCode = 1
    return
  }
  process.stdout.write(`Backup OK (${result.files} files verified)\n`)
})

export default Runtime.handler(Commands.commands.backup.commands.verify, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
