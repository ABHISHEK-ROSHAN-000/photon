import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import * as fs from "node:fs/promises"
import path from "node:path"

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
  const parsed = JSON.parse(text) as BackupManifest
  if (parsed.format !== 1 || !Array.isArray(parsed.files)) throw new Error(`Not a Photon backup (bad manifest): ${dir}`)

  return parsed
}

export async function verifyBackup(dir: string): Promise<{ ok: boolean; errors: string[]; files: number }> {
  const manifest = await readManifest(dir)
  const errors: string[] = []

  for (const file of manifest.files) {
    const full = path.join(dir, ...file.path.split("/"))
    if (!(await Bun.file(full).exists())) {
      errors.push(`missing: ${file.path}`)
      continue
    }
    const actual = await hashFile(full)
    if (actual.sha256 !== file.sha256) errors.push(`hash mismatch: ${file.path}`)
    else if (actual.size !== file.size) errors.push(`size mismatch: ${file.path}`)
  }

  return { ok: errors.length === 0, errors, files: manifest.files.length }
}

/** Restores a verified backup over the given dirs. Callers must stop the daemon first. */
export async function restoreBackup(dir: string, dirs: BackupDirs): Promise<void> {
  const check = await verifyBackup(dir)
  if (!check.ok) throw new Error(`Backup verification failed:\n${check.errors.join("\n")}`)

  const copies: Array<{ from: string; to: string }> = []
  const database = path.join(dir, "database.sqlite")
  if (await Bun.file(database).exists()) copies.push({ from: database, to: dirs.database })
  const vaultKey = path.join(dir, "vault", "key.json")
  if (await Bun.file(vaultKey).exists()) copies.push({ from: vaultKey, to: path.join(dirs.state, "vault", "key.json") })

  const sections: Array<readonly [string, string]> = [
    ["config", dirs.config],
    ["agents", path.join(dirs.root, "agents")],
    ["memory", path.join(dirs.root, "memory")],
  ]
  for (const [name, base] of sections) {
    for (const file of await walk(path.join(dir, name))) {
      copies.push({ from: file, to: path.join(base, path.relative(path.join(dir, name), file)) })
    }
  }

  for (const copy of copies) await copyInto(copy.from, copy.to)
}
