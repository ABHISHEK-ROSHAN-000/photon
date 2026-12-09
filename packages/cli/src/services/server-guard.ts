import { Flock } from "@opencode/util/flock"
import { randomUUID } from "node:crypto"
import * as fs from "node:fs/promises"
import * as path from "node:path"

const lockKey = "photon-server-state"
const lockOptions = { staleMs: 10_000 }

export function withLock<A>(state: string, run: () => Promise<A>) {
  return Flock.withLock(lockKey, run, { ...lockOptions, dir: path.join(state, "locks") })
}

export async function register(state: string) {
  const directory = path.join(state, "servers")
  const file = path.join(directory, `serve-${process.pid}-${randomUUID()}.json`)
  await withLock(state, async () => {
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(file, JSON.stringify({ pid: process.pid }), { flag: "wx", mode: 0o600 })
  })
  return {
    release: () => withLock(state, () => fs.rm(file, { force: true })),
  }
}

export async function hasRunning(state: string, exceptCurrentProcess = false) {
  const directory = path.join(state, "servers")
  const files = await fs.readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return []
    throw error
  })

  for (const name of files) {
    const file = path.join(directory, name)
    const pid = await fs
      .readFile(file, "utf8")
      .then((text) => {
        const value: unknown = JSON.parse(text)
        if (typeof value !== "object" || value === null || !("pid" in value)) return undefined
        return typeof value.pid === "number" && Number.isSafeInteger(value.pid) && value.pid > 0 ? value.pid : undefined
      })
      .catch(() => undefined)

    // A malformed marker is treated as active so a restore never guesses that it is safe to replace data.
    if (pid === undefined) return true
    if (exceptCurrentProcess && pid === process.pid) continue
    if (alive(pid)) return true
    await fs.rm(file, { force: true })
  }

  return false
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH" ? false : true
  }
}

export * as ServerGuard from "./server-guard"
