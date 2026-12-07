import { Effect, Option } from "effect"
import * as path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { createBackup } from "../../../services/backup"
import { dirs, report } from "./shared"

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-")

const handler = Effect.fn("cli.backup.create")(function* (input: Runtime.Input<typeof Commands.commands.backup.commands.create>) {
  const target = Option.getOrUndefined(input.target) ?? path.join(process.cwd(), `photon-backup-${stamp()}`)
  const home = yield* dirs()
  const manifest = yield* Effect.promise(() => createBackup(home, path.resolve(target)))
  process.stdout.write(`Backup created at ${path.resolve(target)} (${manifest.files.length} files)\n`)
  process.stdout.write("This bundle includes secrets (vault key and service password). Store it like your Photon home.\n")
})

export default Runtime.handler(Commands.commands.backup.commands.create, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
