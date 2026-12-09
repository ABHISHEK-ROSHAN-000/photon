import { Cause, Effect } from "effect"
import { Global } from "@opencode/util/global"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServiceConfig } from "../../../services/service-config"
import {
  launchdPlist,
  launchdPlistPath,
  systemdUnit,
  systemdUnitPath,
  windowsStartupShortcutPath,
  windowsStartupShortcutScript,
  windowsServiceScript,
  windowsTaskCreate,
} from "../../../services/service-install"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"

const spawn = (command: string[]) =>
  Effect.promise(async () => {
    const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" })
    const code = await proc.exited

    return { code, stderr: await new Response(proc.stderr).text() }
  })

const handler = Effect.fn("cli.service.install")(function* () {
  const options = yield* ServiceConfig.options()
  const photonHome = options.env?.PHOTON_HOME
  const userHome = os.homedir()
  const print = (line: string) => process.stdout.write(line + "\n")

  if (process.platform === "win32") {
    const command =
      photonHome === undefined
        ? options.command
        : yield* Effect.gen(function* () {
            const global = yield* Global.Service
            const script = path.join(global.bin, "photon-service.cmd")
            yield* Effect.promise(() =>
              fs.writeFile(script, windowsServiceScript(options.command, photonHome), { mode: 0o600 }),
            )
            return ["cmd.exe", "/D", "/S", "/C", script]
          })
    const created = yield* spawn(["schtasks", ...windowsTaskCreate(command)])
    if (created.code === 0) {
      print("Photon daemon registered to start at login (Scheduled Task: Photon).")
      return
    }
    const startup = path.join(
      process.env.APPDATA ?? path.join(userHome, "AppData", "Roaming"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "Startup",
    )
    yield* Effect.promise(
      () =>
        Bun.spawn(["powershell", "-NoProfile", "-NonInteractive", "-Command", windowsStartupShortcutScript(command)], {
          stdout: "ignore",
          stderr: "ignore",
        }).exited,
    )
    print(
      `Scheduled Task failed (${created.stderr.trim()}); installed Startup shortcut fallback: ${windowsStartupShortcutPath(startup)}`,
    )
    return
  }

  if (process.platform === "linux") {
    const unit = systemdUnitPath(userHome)
    yield* Effect.promise(() => fs.mkdir(path.dirname(unit), { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(unit, systemdUnit(options.command, photonHome === undefined ? {} : { PHOTON_HOME: photonHome })),
    )
    yield* spawn(["systemctl", "--user", "daemon-reload"])
    const enabled = yield* spawn(["systemctl", "--user", "enable", "--now", "photon.service"])
    if (enabled.code !== 0) throw new Error(`systemctl enable failed: ${enabled.stderr.trim()}`)
    print(`Photon daemon registered as a systemd user service: ${unit}`)
    return
  }

  if (process.platform === "darwin") {
    const plist = launchdPlistPath(userHome)
    yield* Effect.promise(() => fs.mkdir(path.dirname(plist), { recursive: true }))
    yield* Effect.promise(() =>
      fs.mkdir(path.join(photonHome ?? path.join(userHome, ".photon"), "data", "log"), { recursive: true }),
    )
    yield* Effect.promise(() =>
      fs.writeFile(
        plist,
        launchdPlist(options.command, userHome, photonHome === undefined ? {} : { PHOTON_HOME: photonHome }),
      ),
    )
    yield* spawn(["launchctl", "unload", plist])
    const loaded = yield* spawn(["launchctl", "load", "-w", plist])
    if (loaded.code !== 0) throw new Error(`launchctl load failed: ${loaded.stderr.trim()}`)
    print(`Photon daemon registered with launchd: ${plist}`)
    return
  }

  throw new Error(`Service install is not supported on ${process.platform}`)
})

export default Runtime.handler(Commands.commands.service.commands.install, () =>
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
