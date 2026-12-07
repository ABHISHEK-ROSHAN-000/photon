import { Cause, Effect } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import {
  launchdPlistPath,
  systemdUnitPath,
  windowsStartupShortcutPath,
  windowsTaskDelete,
} from "../../../services/service-install"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"

const spawn = (command: string[]) =>
  Effect.promise(async () => {
    const proc = Bun.spawn(command, { stdout: "ignore", stderr: "ignore" })

    return proc.exited
  })

const handler = Effect.fn("cli.service.uninstall")(function* () {
  const home = os.homedir()
  const print = (line: string) => process.stdout.write(line + "\n")

  if (process.platform === "win32") {
    yield* spawn(["schtasks", ...windowsTaskDelete()])
    const startup = path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup")
    yield* Effect.promise(() => fs.rm(windowsStartupShortcutPath(startup), { force: true }))
    print("Photon login registration removed.")
    return
  }

  if (process.platform === "linux") {
    yield* spawn(["systemctl", "--user", "disable", "--now", "photon.service"])
    yield* Effect.promise(() => fs.rm(systemdUnitPath(home), { force: true }))
    yield* spawn(["systemctl", "--user", "daemon-reload"])
    print("Photon systemd user service removed.")
    return
  }

  if (process.platform === "darwin") {
    const plist = launchdPlistPath(home)
    yield* spawn(["launchctl", "unload", plist])
    yield* Effect.promise(() => fs.rm(plist, { force: true }))
    print("Photon launchd registration removed.")
    return
  }

  throw new Error(`Service uninstall is not supported on ${process.platform}`)
})

export default Runtime.handler(Commands.commands.service.commands.uninstall, () =>
  handler().pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        const error = Cause.squash(cause)
        process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n")
        process.exitCode = 1
      }),
    ),
  ),
)
