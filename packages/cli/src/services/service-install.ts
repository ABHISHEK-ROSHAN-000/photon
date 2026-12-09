import path from "node:path"

export const WINDOWS_TASK = "Photon"
export const SYSTEMD_UNIT = "photon.service"
export const LAUNCHD_LABEL = "ai.photon.daemon"

const quote = (value: string) => (/\s/.test(value) ? `"${value}"` : value)

/** schtasks arguments registering the daemon at logon. */
export function windowsTaskCreate(command: readonly string[]): string[] {
  const target = command.map(quote).join(" ")

  return ["/Create", "/SC", "ONLOGON", "/TN", WINDOWS_TASK, "/TR", target, "/F"]
}

/** Batch launcher for the Scheduled Task and Startup shortcut when the product root is overridden. */
export function windowsServiceScript(command: readonly string[], home: string): string {
  const target = command.map(quote).join(" ")
  return [`@echo off`, `set "PHOTON_HOME=${home.replaceAll("%", "%%")}"`, target, ""].join("\r\n")
}

export function windowsTaskDelete(): string[] {
  return ["/Delete", "/TN", WINDOWS_TASK, "/F"]
}

/** PowerShell that drops a Startup-folder shortcut as fallback when the task cannot be created. */
export function windowsStartupShortcutScript(command: readonly string[]): string {
  const target = command[0] ?? ""
  const args = command.slice(1).map(quote).join(" ")
  const quotedArgs = args.replaceAll("'", "''")
  const quotedTarget = target.replaceAll("'", "''")

  return [
    `$ws = New-Object -ComObject WScript.Shell`,
    `$startup = [Environment]::GetFolderPath('Startup')`,
    `$shortcut = $ws.CreateShortcut((Join-Path $startup 'Photon.lnk'))`,
    `$shortcut.TargetPath = '${quotedTarget}'`,
    `$shortcut.Arguments = '${quotedArgs}'`,
    `$shortcut.WorkingDirectory = '${quotedTarget.replace(/[^\\]+$/, "")}'`,
    `$shortcut.Save()`,
  ].join("; ")
}

export function windowsStartupShortcutPath(startupDir: string): string {
  return path.join(startupDir, "Photon.lnk")
}

export function systemdUnit(command: readonly string[], env: Record<string, string> = {}): string {
  const exec = command.map((part) => (/\s/.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part)).join(" ")
  const environment = Object.entries(env).map(([key, value]) => `Environment=${systemdValue(`${key}=${value}`)}`)

  return [
    "[Unit]",
    "Description=Photon daemon",
    "After=network.target",
    "",
    "[Service]",
    `ExecStart=${exec}`,
    ...environment,
    "Restart=on-failure",
    "RestartSec=5",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n")
}

export function systemdUnitPath(home: string): string {
  return path.join(home, ".config", "systemd", "user", SYSTEMD_UNIT)
}

export function launchdPlist(command: readonly string[], home: string, env: Record<string, string> = {}): string {
  const args = command.map((part) => `    <string>${xml(part)}</string>`).join("\n")
  const environment = Object.entries(env).flatMap(([key, value]) => [
    `    <key>${xml(key)}</key>`,
    `    <string>${xml(value)}</string>`,
  ])
  const log = path.join(env.PHOTON_HOME ?? path.join(home, ".photon"), "data", "log")

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${LAUNCHD_LABEL}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    args,
    "  </array>",
    ...(environment.length === 0 ? [] : ["  <key>EnvironmentVariables</key>", "  <dict>", ...environment, "  </dict>"]),
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>StandardOutPath</key>",
    `  <string>${xml(path.join(log, "photon.out.log"))}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${xml(path.join(log, "photon.err.log"))}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n")
}

export function launchdPlistPath(home: string): string {
  return path.join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`)
}

function xml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

function systemdValue(value: string) {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`
}

export * as ServiceInstall from "./service-install"
