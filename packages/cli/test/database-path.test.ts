import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import * as fs from "node:fs/promises"
import path from "node:path"
import { databasePath } from "../src/database-path"
import { tmpdir } from "./fixture/tmpdir"

const databaseEnv = ["PHOTON_DB", "OPENCODE_DB"] as const

async function withDatabaseEnv<A>(run: () => Promise<A>) {
  const previous = Object.fromEntries(databaseEnv.map((key) => [key, process.env[key]]))
  databaseEnv.forEach((key) => delete process.env[key])
  try {
    return await run()
  } finally {
    databaseEnv.forEach((key) => {
      const value = previous[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    })
  }
}

async function makeDatabase(file: string, body: string) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const database = new Database(file)
  database.exec("CREATE TABLE memo (body text NOT NULL)")
  database.query("INSERT INTO memo VALUES (?)").run(body)
  database.close()
}

function databaseBody(file: string) {
  const database = new Database(file, { readonly: true })
  const row = database.query("SELECT body FROM memo").get() as { body: string }
  database.close()
  return row.body
}

test("migrates the legacy database to photon.sqlite without leaving the old filename", async () =>
  withDatabaseEnv(async () => {
    await using root = await tmpdir()
    const data = path.join(root.path, "data")
    const state = path.join(root.path, "state")
    const legacy = path.join(data, "opencode-local.db")
    const photon = path.join(data, "photon.sqlite")
    await makeDatabase(legacy, "preserved")

    expect(await databasePath(data, state)).toBe(photon)
    expect(databaseBody(photon)).toBe("preserved")
    expect(await Bun.file(legacy).exists()).toBe(false)
  }))

test.each([
  { name: "Photon and legacy files coexist", files: ["photon.sqlite", "opencode-local.db"] },
  { name: "multiple channel databases coexist", files: ["opencode-local.db", "opencode.db"] },
])("refuses ambiguous database state when $name", async ({ files }) =>
  withDatabaseEnv(async () => {
    await using root = await tmpdir()
    const data = path.join(root.path, "data")
    const state = path.join(root.path, "state")
    await Promise.all(files.map((file) => makeDatabase(path.join(data, file), file)))

    await expect(databasePath(data, state)).rejects.toThrow(/No database was changed/)
    await Promise.all(files.map(async (file) => expect(await Bun.file(path.join(data, file)).exists()).toBe(true)))
  }),
)

test("does not migrate while another Photon process is registered", async () =>
  withDatabaseEnv(async () => {
    await using root = await tmpdir()
    const data = path.join(root.path, "data")
    const state = path.join(root.path, "state")
    const legacy = path.join(data, "opencode-local.db")
    await makeDatabase(legacy, "in-use")
    const markers = path.join(state, "servers")
    await fs.mkdir(markers, { recursive: true })
    await fs.writeFile(path.join(markers, "serve-parent.json"), JSON.stringify({ pid: process.ppid }))

    expect(await databasePath(data, state)).toBe(legacy)
    expect(await Bun.file(path.join(data, "photon.sqlite")).exists()).toBe(false)
    expect(databaseBody(legacy)).toBe("in-use")
  }))

test("an explicit Photon database path bypasses legacy migration", async () =>
  withDatabaseEnv(async () => {
    await using root = await tmpdir()
    const data = path.join(root.path, "data")
    const state = path.join(root.path, "state")
    const legacy = path.join(data, "opencode-local.db")
    const configured = path.join(root.path, "custom.sqlite")
    await makeDatabase(legacy, "legacy")
    process.env.PHOTON_DB = configured

    expect(await databasePath(data, state)).toBe(configured)
    expect(await Bun.file(legacy).exists()).toBe(true)
    expect(await Bun.file(configured).exists()).toBe(false)
  }))
