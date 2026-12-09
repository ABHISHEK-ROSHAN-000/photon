export * as Vault from "./vault.js"

import { asc, eq } from "drizzle-orm"
import { Context, DateTime, Effect, Layer, Result, Schema } from "effect"
import { Vault as VaultSchema } from "@opencode/schema/vault"
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { execFile } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { Bus } from "./bus.js"
import { Database } from "./database/database.js"
import { VaultTable } from "./vault/sql.js"
import { makeGlobalNode, Node } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { registerSecret } from "@opencode/util/redact"

export const ID = VaultSchema.ID
export type ID = VaultSchema.ID

export const Info = VaultSchema.Info
export type Info = VaultSchema.Info

export const PutInput = VaultSchema.PutInput
export type PutInput = VaultSchema.PutInput

export const Event = VaultSchema.Event

const KEY_VERSION = 1
const KEY_BYTES = 32

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("Vault.NotFoundError", {
  entryID: ID,
  message: Schema.String,
}) {}

export class InvalidError extends Schema.TaggedError<InvalidError>()("Vault.InvalidError", {
  message: Schema.String,
}) {}

type Row = typeof VaultTable.$inferSelect

export interface Interface {
  /** Metadata for every entry, oldest first. Never includes secret values. */
  readonly list: () => Effect.Effect<Info[]>
  /** Seals a secret (creating or replacing an entry) and returns its metadata. */
  readonly put: (input: PutInput) => Effect.Effect<Info, InvalidError>
  /** Deletes an entry. The value stays registered for redaction until process restart. */
  readonly remove: (id: ID) => Effect.Effect<void, NotFoundError>
  /**
   * Decrypts a secret for daemon-internal use (connectors). There is deliberately
   * no HTTP endpoint for this: values never leave the daemon process.
   */
  readonly resolve: (id: ID) => Effect.Effect<string, NotFoundError | InvalidError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Vault") {}

const aadFor = (id: ID) => Buffer.from(`Photon vault v1:${id}`, "utf8")

function seal(key: Buffer, id: ID, value: string) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, nonce)
  cipher.setAAD(aadFor(id))
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()])

  return { ciphertext: ciphertext.toString("base64"), nonce: nonce.toString("base64") }
}

function open(key: Buffer, id: ID, ciphertext: string, nonce: string): string {
  const raw = Buffer.from(ciphertext, "base64")
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64"))
  decipher.setAAD(aadFor(id))
  decipher.setAuthTag(raw.subarray(raw.length - 16))

  return Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString("utf8")
}

function powershell(script: string, input: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { env: { ...process.env, PHOTON_VAULT_KEY_B64: input }, windowsHide: true },
      (error, stdout) => (error ? rejectPromise(error) : resolvePromise(stdout.trim())),
    )
  })
}

const dpapiProtect = `Add-Type -AssemblyName System.Security
$b=[Convert]::FromBase64String($env:PHOTON_VAULT_KEY_B64)
$e=[Text.Encoding]::UTF8.GetBytes('PhotonVault')
$p=[Security.Cryptography.ProtectedData]::Protect($b,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($p))`

const dpapiUnprotect = `Add-Type -AssemblyName System.Security
$b=[Convert]::FromBase64String($env:PHOTON_VAULT_KEY_B64)
$e=[Text.Encoding]::UTF8.GetBytes('PhotonVault')
$p=[Security.Cryptography.ProtectedData]::Unprotect($b,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($p))`

type KeyFile = { version: number; wrapped: "dpapi" | "file"; data: string }

const loadKey = Effect.fnUntraced(function* (file: string) {
  const fail = (message: string) => new InvalidError({ message })
  const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
  const isMissing = (cause: unknown) =>
    typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT"

  const create = Effect.gen(function* () {
    const key = randomBytes(KEY_BYTES)
    let wrapped: KeyFile["wrapped"] = "file"
    let data = key.toString("base64")

    if (process.platform === "win32") {
      data = yield* Effect.tryPromise({
        try: () => powershell(dpapiProtect, data),
        catch: (cause) => fail(`Vault key could not be protected with DPAPI: ${messageOf(cause)}`),
      })
      if (!data) return yield* fail("Vault key could not be protected with DPAPI")
      wrapped = "dpapi"
    }

    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
        await writeFile(file, JSON.stringify({ version: KEY_VERSION, wrapped, data } satisfies KeyFile), {
          flag: "wx",
          mode: 0o600,
        })
      },
      catch: (cause) => fail(`Vault key could not be created: ${messageOf(cause)}`),
    })

    return key
  })

  const existing = yield* Effect.result(Effect.tryPromise({
    try: () => readFile(file, "utf8"),
    catch: (cause) => cause,
  }))

  if (Result.isFailure(existing)) {
    if (isMissing(existing.failure)) return yield* create
    return yield* fail(`Vault key could not be read: ${messageOf(existing.failure)}`)
  }

  const raw = existing.success

  let parsed: KeyFile

  try {
    parsed = JSON.parse(raw) as KeyFile
  } catch {
    return yield* fail("Vault key file is corrupt; refusing to generate a replacement that would orphan entries")
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof parsed.data !== "string" ||
    (parsed.wrapped !== "dpapi" && parsed.wrapped !== "file")
  )
    return yield* fail("Vault key file is corrupt; refusing to generate a replacement that would orphan entries")

  if (parsed.version !== KEY_VERSION) return yield* fail(`Unsupported vault key version: ${parsed.version}`)

  if (parsed.wrapped === "file") {
    const key = Buffer.from(parsed.data, "base64")
    if (key.length !== KEY_BYTES) return yield* fail("Vault key file holds an invalid key length")

    return key
  }

  const key = yield* Effect.tryPromise({
    try: async () => Buffer.from(await powershell(dpapiUnprotect, parsed.data), "base64"),
    catch: (cause) =>
      fail(`Vault key could not be unwrapped (DPAPI): ${cause instanceof Error ? cause.message : String(cause)}`),
  })

  if (key.length !== KEY_BYTES) return yield* fail("Vault key unwrapped to an invalid length")

  return key
})

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const global = yield* Global.Service

    const keyFile = path.join(global.state, "vault", "key.json")
    // A corrupt or unwrappable key must fail loudly at startup, never silently rotate.
    const key = yield* loadKey(keyFile).pipe(Effect.orDie)

    const stored = (row: Row): Info => ({
      id: row.id,
      label: row.label,
      provider: row.provider,
      keyVersion: row.key_version,
      time: { created: DateTime.makeUnsafe(row.time_created), updated: DateTime.makeUnsafe(row.time_updated) },
    })

    const decrypt = (row: Row) =>
      Effect.try({
        try: () => open(key, row.id, row.ciphertext, row.nonce),
        catch: (cause) =>
          new InvalidError({
            message: `Vault entry ${row.id} could not be decrypted: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      })

    // Register every existing secret for redaction so logs/events scrub them from the start.
    const existing = yield* db.select().from(VaultTable).all().pipe(Effect.orDie)

    for (const row of existing) {
      const result = yield* decrypt(row).pipe(Effect.result)
      if (result._tag === "Success") registerSecret(result.success)
    }

    const list = Effect.fn("Vault.list")(function* () {
      const rows = yield* db
        .select()
        .from(VaultTable)
        .orderBy(asc(VaultTable.time_created), asc(VaultTable.id))
        .all()
        .pipe(Effect.orDie)
      return rows.map(stored)
    })

    const put = Effect.fn("Vault.put")(function* (input: PutInput) {
      const id = input.id ?? ID.create()
      const sealed = seal(key, id, input.value)
      const now = Date.now()
      const current = yield* db
        .select()
        .from(VaultTable)
        .where(eq(VaultTable.id, id))
        .get()
        .pipe(Effect.orDie)

      if (current) {
        yield* db
          .update(VaultTable)
          .set({
            label: input.label,
            provider: input.provider,
            ciphertext: sealed.ciphertext,
            nonce: sealed.nonce,
            key_version: KEY_VERSION,
            time_updated: now,
          })
          .where(eq(VaultTable.id, id))
          .run()
          .pipe(Effect.orDie)
        registerSecret(input.value)
        yield* bus.publish(Event.Updated, { entryID: id }, { global: true })
      } else {
        yield* db
          .insert(VaultTable)
          .values({
            id,
            label: input.label,
            provider: input.provider,
            ciphertext: sealed.ciphertext,
            nonce: sealed.nonce,
            key_version: KEY_VERSION,
            time_created: now,
            time_updated: now,
          })
          .run()
          .pipe(Effect.orDie)
        registerSecret(input.value)
        yield* bus.publish(Event.Created, { entryID: id }, { global: true })
      }

      const row = yield* db
        .select()
        .from(VaultTable)
        .where(eq(VaultTable.id, id))
        .get()
        .pipe(Effect.orDie)

      return stored(row!)
    })

    const remove = Effect.fn("Vault.remove")(function* (id: ID) {
      const row = yield* db
        .select()
        .from(VaultTable)
        .where(eq(VaultTable.id, id))
        .get()
        .pipe(Effect.orDie)
      if (!row) return yield* new NotFoundError({ entryID: id, message: `Vault entry not found: ${id}` })

      yield* db.delete(VaultTable).where(eq(VaultTable.id, id)).run().pipe(Effect.orDie)
      yield* bus.publish(Event.Removed, { entryID: id }, { global: true })
    })

    const resolve = Effect.fn("Vault.resolve")(function* (id: ID) {
      const row = yield* db
        .select()
        .from(VaultTable)
        .where(eq(VaultTable.id, id))
        .get()
        .pipe(Effect.orDie)
      if (!row) return yield* new NotFoundError({ entryID: id, message: `Vault entry not found: ${id}` })

      return yield* decrypt(row)
    })

    return Service.of({ list, put, remove, resolve })
  }),
)

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Global.node],
})
