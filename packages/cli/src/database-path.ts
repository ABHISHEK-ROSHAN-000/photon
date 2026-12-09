import { Database } from "bun:sqlite"
import { constants } from "node:fs"
import * as fs from "node:fs/promises"
import path from "node:path"
import { ServerGuard } from "./services/server-guard"

export async function databasePath(data: string, state: string) {
  const configured = process.env.PHOTON_DB ?? process.env.OPENCODE_DB
  if (configured !== undefined) return configured === ":memory:" ? configured : path.resolve(data, configured)

  const target = path.resolve(data, "photon.sqlite")

  return ServerGuard.withLock(state, async () => {
    const targetFiles = [target, `${target}-wal`, `${target}-shm`]
    const foundTarget = await Promise.all(targetFiles.map(exists))
    const names = await fs.readdir(data).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return []
      throw error
    })
    const legacyDatabases = names
      .filter((name) => /^opencode(?:-[a-zA-Z0-9._-]+)?\.db$/.test(name))
      .map((name) => path.join(data, name))
    const legacyFiles = await Promise.all(
      legacyDatabases.map(async (file) => ({
        database: file,
        exists: await exists(file),
        wal: await exists(`${file}-wal`),
        shm: await exists(`${file}-shm`),
      })),
    )
    const foundLegacy = legacyFiles.some((file) => file.exists || file.wal || file.shm)
    if (foundTarget.some(Boolean) && foundLegacy) {
      throw new Error(
        `Both Photon and legacy database files exist in ${data}. No database was changed; back up both, then keep or merge the data you need before removing either set.`,
      )
    }
    if (foundTarget.some(Boolean)) {
      if (!foundTarget[0]) throw new Error(`Photon database sidecars exist without ${target}; refusing to open it.`)
      return target
    }
    if (legacyFiles.some((file) => !file.exists && (file.wal || file.shm))) {
      throw new Error(
        `Legacy database sidecars exist without their database in ${data}; refusing to create a new database.`,
      )
    }
    const legacy = legacyFiles.filter((file) => file.exists)
    if (legacy.length > 1) {
      throw new Error(
        `Multiple legacy database files exist in ${data}: ${legacy.map((file) => file.database).join(", ")}. No database was changed; back them up and choose the data to keep before starting Photon.`,
      )
    }
    if (legacy.length === 0) return target
    const source = legacy[0].database
    if (await ServerGuard.hasRunning(state, true)) return source

    const database = new Database(source, { create: false })
    let checkpoint: { busy: number } | null
    try {
      checkpoint = database.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number } | null
    } finally {
      database.close()
    }
    if (checkpoint?.busy) throw new Error(`The legacy database ${source} is busy; stop Photon before migrating it.`)

    const sourceFiles = [source, `${source}-wal`, `${source}-shm`]
    const foundFiles = await Promise.all(sourceFiles.map(exists))
    const moved: Array<{ source: string; backup: string }> = []
    const created: string[] = []
    try {
      await fs.copyFile(source, target, constants.COPYFILE_EXCL)
      created.push(target)
      await fs.chmod(target, 0o600)
      const migrated = new Database(target, { readonly: true })
      try {
        migrated.query("PRAGMA schema_version").get()
      } finally {
        migrated.close()
      }
      for (const [index, file] of sourceFiles.entries()) {
        if (!foundFiles[index]) continue
        const backup = `${file}.photon-migrated-${process.pid}`
        await fs.rename(file, backup)
        moved.push({ source: file, backup })
      }
    } catch (cause) {
      await Promise.all(created.map((file) => fs.rm(file, { force: true }).catch(() => undefined)))
      await Promise.all(moved.reverse().map(({ source, backup }) => fs.rename(backup, source).catch(() => undefined)))
      throw new Error(`Could not safely migrate ${source} to ${target}; the legacy database was kept.`, { cause })
    }

    await Promise.all(moved.map(({ backup }) => fs.rm(backup, { force: true })))
    return target
  })
}

async function exists(file: string) {
  return fs
    .lstat(file)
    .then(() => true)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return false
      throw error
    })
}

export * as DatabasePath from "./database-path"
