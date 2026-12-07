import { Effect } from "effect"
import { Service } from "@opencode/client/effect/service"
import * as path from "node:path"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { restoreBackup } from "../../../services/backup"
import { ServiceConfig } from "../../../services/service-config"
import { dirs, report } from "./shared"

const handler = Effect.fn("cli.backup.restore")(function* (input: Runtime.Input<typeof Commands.commands.backup.commands.restore>) {
  const found = yield* Service.discover({ file: yield* ServiceConfig.registrationFile() })
  if (found) return yield* Effect.fail(new Error("Photon daemon is running. Stop it first: photon service stop"))

  const home = yield* dirs()
  yield* Effect.promise(() => restoreBackup(path.resolve(input.path), home))
  process.stdout.write("Backup restored. Start Photon again: photon start\n")
})

export default Runtime.handler(Commands.commands.backup.commands.restore, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
