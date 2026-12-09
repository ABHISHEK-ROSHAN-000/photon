import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { databasePath } from "../../../database-path"
import * as path from "node:path"

export const dirs = Effect.fn("cli.backup.dirs")(function* () {
  const global = yield* Global.Service

  return {
    root: path.dirname(global.data),
    data: global.data,
    config: global.config,
    state: global.state,
    database: yield* Effect.promise(() => databasePath(global.data, global.state)),
  }
})

export function report(error: unknown) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n")
  process.exitCode = 1
}
