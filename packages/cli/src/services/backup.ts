import { Database } from "bun:sqlite"
import { createHash, randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import * as fs from "node:fs/promises"
import path from "node:path"
import { ServerGuard } from "./server-guard"

export interface BackupDirs {
  /** Product root (parent of data/config/state; holds agents/ and memory/). */
  readonly root: string
  readonly data: string
  readonly config: string
  readonly state: string
  /** Absolute path of the live sqlite database file. */
  readonly database: string
}

export interface BackupFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

export interface BackupManifest {
  readonly format: 1
  readonly createdAt: string
  readonly files: readonly BackupFile[]
}

const MANIFEST = "manifest.json"

async function walk(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])

  return (
    await Promise.all(
      entries.map(async (entry) => {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) return walk(full)
        if (entry.isFile()) return [full]

        return []
      }),
    )
  ).flat()
}

async function hashFile(file: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash("sha256")
  let size = 0
  for await (const chunk of createReadStream(file)) {
    size += (chunk as Buffer).length
    hash.update(chunk as Buffer)
  }

  return { size, sha256: hash.digest("hex") }
}

async function copyInto(source: string, target: string) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.copyFile(source, target)
}

async function snapshotDatabase(source: string, target: string) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.rm(target, { force: true })
  const db = new Database(source, { readonly: true })
  try {
    db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`)
  } finally {
    db.close()
  }
}

/**
 * Creates a backup bundle directory: a WAL-safe database snapshot (VACUUM INTO),
 * the vault key, config, bot workspaces/memory, and a hashed manifest.
 * The bundle contains secrets (vault key, service password in config) — treat it like the home itself.
 */
export async function createBackup(dirs: BackupDirs, target: string): Promise<BackupManifest> {
  await fs.mkdir(target, { recursive: true })

  const jobs: Array<{ from: string; to: string }> = []
  const queue = (fromDir: string, toDir: string) => {
    jobs.push({ from: fromDir, to: toDir })
  }

  queue(path.join(dirs.state, "vault"), path.join(target, "vault"))
  queue(dirs.config, path.join(target, "config"))
  queue(path.join(dirs.root, "agents"), path.join(target, "agents"))
  queue(path.join(dirs.root, "memory"), path.join(target, "memory"))

  for (const job of jobs) {
    for (const file of await walk(job.from)) {
      await copyInto(file, path.join(job.to, path.relative(job.from, file)))
    }
  }

  if (await Bun.file(dirs.database).exists()) {
    await snapshotDatabase(dirs.database, path.join(target, "database.sqlite"))
  }

  const files: BackupFile[] = []
  for (const file of (await walk(target)).sort()) {
    const relative = path.relative(target, file)
    if (relative === MANIFEST) continue
    files.push({ path: relative.split(path.sep).join("/"), ...(await hashFile(file)) })
  }

  const manifest: BackupManifest = { format: 1, createdAt: new Date().toISOString(), files }
  await Bun.write(path.join(target, MANIFEST), JSON.stringify(manifest, null, 2) + "\n")

  return manifest
}

export async function readManifest(dir: string): Promise<BackupManifest> {
  const text = await Bun.file(path.join(dir, MANIFEST)).text()
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== "object" || parsed === null || !("format" in parsed) || !("files" in parsed))
    throw new Error(`Not a Photon backup (bad manifest): ${dir}`)
  if (parsed.format !== 1 || !Array.isArray(parsed.files)) throw new Error(`Not a Photon backup (bad manifest): ${dir}`)
  if (
    parsed.files.some(
      (file) =>
        typeof file !== "object" ||
        file === null ||
        !("path" in file) ||
        typeof file.path !== "string" ||
        !("size" in file) ||
        typeof file.size !== "number" ||
        !("sha256" in file) ||
        typeof file.sha256 !== "string",
    )
  ) {
    throw new Error(`Not a Photon backup (bad manifest): ${dir}`)
  }

  return parsed as BackupManifest
}

export async function verifyBackup(dir: string): Promise<{ ok: boolean; errors: string[]; files: number }> {
  const manifest = await readManifest(dir)
  const errors: string[] = []
  const listed = new Set<string>()

  for (const file of manifest.files) {
    if (!safePath(file.path)) {
      errors.push(`invalid path: ${file.path}`)
      continue
    }
    if (listed.has(file.path)) {
      errors.push(`duplicate path: ${file.path}`)
      continue
    }
    listed.add(file.path)
    const full = path.join(dir, ...file.path.split("/"))
    if (!(await Bun.file(full).exists())) {
      errors.push(`missing: ${file.path}`)
      continue
    }
    const actual = await hashFile(full)
    if (actual.sha256 !== file.sha256) errors.push(`hash mismatch: ${file.path}`)
    else if (actual.size !== file.size) errors.push(`size mismatch: ${file.path}`)
  }

  for (const file of await walk(dir)) {
    const relative = path.relative(dir, file).split(path.sep).join("/")
    if (relative !== MANIFEST && !listed.has(relative)) errors.push(`unlisted: ${relative}`)
  }

  return { ok: errors.length === 0, errors, files: manifest.files.length }
}

/** Replaces the Photon-owned files with a verified snapshot. */
export async function restoreBackup(dir: string, dirs: BackupDirs): Promise<void> {
  await ServerGuard.withLock(dirs.state, async () => {
    if (await ServerGuard.hasRunning(dirs.state))
      throw new Error("Photon is running. Stop it before restoring a backup.")
    const check = await verifyBackup(dir)
    if (!check.ok) throw new Error(`Backup verification failed:\n${check.errors.join("\n")}`)

    const stages: Array<{ target: string; root: string; replacement?: string }> = []
    const changes: Array<{ readonly target: string; backup?: string; installed: boolean }> = []
    try {
      for (const [name, target] of [
        ["config", dirs.config],
        ["agents", path.join(dirs.root, "agents")],
        ["memory", path.join(dirs.root, "memory")],
        ["vault", path.join(dirs.state, "vault")],
      ] as const) {
        const root = await stageDirectory(path.dirname(target), path.basename(target))
        stages.push({ target, root, replacement: root })
        for (const file of await walk(path.join(dir, name))) {
          await copyInto(file, path.join(root, path.relative(path.join(dir, name), file)))
        }
        if (name === "vault" && (await exists(path.join(root, "key.json"))))
          await fs.chmod(path.join(root, "key.json"), 0o600)
      }

      const database = path.join(dir, "database.sqlite")
      const databaseRoot = await stageDirectory(path.dirname(dirs.database), path.basename(dirs.database))
      const databaseStage: { target: string; root: string; replacement?: string } = {
        target: dirs.database,
        root: databaseRoot,
      }
      stages.push(databaseStage)
      const replacement = (await Bun.file(database).exists())
        ? path.join(databaseRoot, path.basename(dirs.database))
        : undefined
      if (replacement) await copyInto(database, replacement)
      databaseStage.replacement = replacement
      stages.push({ target: `${dirs.database}-wal`, root: databaseRoot })
      stages.push({ target: `${dirs.database}-shm`, root: databaseRoot })

      for (const stage of stages) {
        const change = { target: stage.target, installed: false } as {
          target: string
          backup?: string
          installed: boolean
        }
        changes.push(change)
        if (await exists(stage.target)) {
          change.backup = `${stage.target}.photon-restore-${randomUUID()}`
          await fs.rename(stage.target, change.backup)
        }
        if (stage.replacement) {
          await fs.rename(stage.replacement, stage.target)
          change.installed = true
        }
      }
    } catch (cause) {
      const rollback = await Promise.allSettled(
        changes.reverse().map(async (change) => {
          if (change.installed) await fs.rm(change.target, { recursive: true, force: true })
          if (change.backup) await fs.rename(change.backup, change.target)
        }),
      )
      await Promise.all(
        stages.map((stage) => fs.rm(stage.root, { recursive: true, force: true }).catch(() => undefined)),
      )
      const failed = rollback.filter((result) => result.status === "rejected")
      if (failed.length > 0) {
        throw new Error(
          "Backup restore failed and Photon could not fully roll back; inspect the restore backup files before starting Photon.",
          {
            cause,
          },
        )
      }
      throw new Error("Backup restore failed; the previous Photon files were restored.", { cause })
    }

    await Promise.all(
      changes.flatMap((change) => (change.backup ? [fs.rm(change.backup, { recursive: true, force: true })] : [])),
    )
    await Promise.all(stages.map((stage) => fs.rm(stage.root, { recursive: true, force: true })))
  })
}

async function stageDirectory(parent: string, name: string) {
  await fs.mkdir(parent, { recursive: true })
  return fs.mkdtemp(path.join(parent, `.${name}.photon-restore-`))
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

function safePath(file: string) {
  return (
    file.length > 0 &&
    !file.includes("\\") &&
    !path.posix.isAbsolute(file) &&
    file.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  )
}
