import { Database } from "bun:sqlite"
import { describe, expect, test } from "bun:test"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { createBackup, restoreBackup, verifyBackup, type BackupDirs } from "../src/services/backup"
import { launchdPlist, systemdUnit, windowsStartupShortcutScript, windowsTaskCreate } from "../src/services/service-install"

async function fixture(root: string): Promise<BackupDirs> {
  const dirs: BackupDirs = {
    root,
    data: path.join(root, "data"),
    config: path.join(root, "config"),
    state: path.join(root, "state"),
    database: path.join(root, "data", "photon.db"),
  }
  await fs.mkdir(path.join(dirs.state, "vault"), { recursive: true })
  await fs.mkdir(path.join(dirs.config), { recursive: true })
  await fs.mkdir(path.join(root, "agents", "bot_a", "workspace"), { recursive: true })
  await fs.mkdir(path.join(root, "memory"), { recursive: true })
  await fs.mkdir(dirs.data, { recursive: true })

  const db = new Database(dirs.database, { create: true })
  db.exec("CREATE TABLE memo (body text NOT NULL); INSERT INTO memo VALUES ('hello backup')")
  db.close()

  await Bun.write(path.join(dirs.state, "vault", "key.json"), JSON.stringify({ version: 1, wrapped: "file", data: "secret-key" }))
  await Bun.write(path.join(dirs.config, "service.json"), JSON.stringify({ password: "pw" }))
  await Bun.write(path.join(root, "agents", "bot_a", "workspace", "AGENTS.md"), "# Bot A\n")
  await Bun.write(path.join(root, "memory", "MEMORY.md"), "remember this")

  return dirs
}

describe("backup", () => {
  test("create, verify, tamper detection, and restore roundtrip", async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "photon-backup-test-"))
    try {
      const source = await fixture(path.join(base, "home-a"))
      const target = path.join(base, "bundle")

      const manifest = await createBackup(source, target)
      expect(manifest.files.map((file) => file.path)).toContain("database.sqlite")
      expect(manifest.files.map((file) => file.path)).toContain("vault/key.json")
      expect(manifest.files.map((file) => file.path)).toContain("agents/bot_a/workspace/AGENTS.md")

      expect(await verifyBackup(target)).toEqual({ ok: true, errors: [], files: manifest.files.length })

      const restored = await fixture(path.join(base, "home-b"))
      await restoreBackup(target, restored)
      expect(await Bun.file(path.join(restored.state, "vault", "key.json")).text()).toContain("secret-key")
      expect(await Bun.file(path.join(restored.root, "memory", "MEMORY.md")).text()).toBe("remember this")
      const db = new Database(restored.database, { readonly: true })
      const row = db.query("SELECT body FROM memo").get() as { body: string }
      db.close()
      expect(row.body).toBe("hello backup")

      await Bun.write(path.join(target, "memory", "MEMORY.md"), "tampered")
      const bad = await verifyBackup(target)
      expect(bad.ok).toBe(false)
      expect(bad.errors.join("\n")).toContain("MEMORY.md")
      await expect(restoreBackup(target, restored)).rejects.toThrow("verification failed")
    } finally {
      await fs.rm(base, { recursive: true, force: true })
    }
  })
})

describe("service install generators", () => {
  test("windows task, systemd unit, and launchd plist carry the serve command", () => {
    const command = ["/opt/photon/photon", "serve", "--service"]

    const task = windowsTaskCreate(command)
    expect(task).toContain("ONLOGON")
    expect(task.join(" ")).toContain("/opt/photon/photon serve --service")

    const unit = systemdUnit(command)
    expect(unit).toContain("ExecStart=/opt/photon/photon serve --service")
    expect(unit).toContain("WantedBy=default.target")

    const plist = launchdPlist(command, "/Users/test")
    expect(plist).toContain("ai.photon.daemon")
    expect(plist).toContain("<key>RunAtLoad</key>")

    expect(windowsStartupShortcutScript(command)).toContain("Photon.lnk")
  })
})
