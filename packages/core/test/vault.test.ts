import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { eq } from "drizzle-orm"
import { Cause, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Vault } from "@opencode/core/vault"
import { VaultTable } from "@opencode/core/vault/sql"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { redactString } from "@opencode/util/redact"
import { testEffect } from "./lib/effect"
import { tmpdirScoped } from "./fixture/tmpdir"

const layer = AppNodeBuilder.build(
  LayerNode.group([Database.node, Bus.node, Global.node, Vault.node]),
  [Bus.node.replace(Bus.configured({ persist: true }))],
)

const it = testEffect(layer)

const setup = Effect.fnUntraced(function* () {
  return yield* Vault.Service
})

const SECRET = "vault-test-secret-value-1234567890"

describe("Vault service", () => {
  it.effect("seals, resolves, replaces, and removes without exposing values in metadata", () =>
    Effect.gen(function* () {
      const vault = yield* setup()

      const entry = yield* vault.put({ label: "Google refresh token", provider: "google", value: SECRET })
      expect(entry.label).toBe("Google refresh token")
      expect(JSON.stringify(entry)).not.toContain(SECRET)
      expect(yield* vault.resolve(entry.id)).toBe(SECRET)

      const listed = yield* vault.list()
      expect(listed).toHaveLength(1)
      expect(JSON.stringify(listed)).not.toContain(SECRET)

      const replaced = yield* vault.put({ id: entry.id, label: "Google refresh token", provider: "google", value: "second-secret-value-0987654321" })
      expect(replaced.id).toBe(entry.id)
      expect(yield* vault.resolve(entry.id)).toBe("second-secret-value-0987654321")
      expect(yield* vault.list()).toHaveLength(1)

      yield* vault.remove(entry.id)
      expect(yield* vault.list()).toEqual([])
      const missing = yield* vault.resolve(entry.id).pipe(Effect.flip)
      expect(missing).toBeInstanceOf(Vault.NotFoundError)
    }),
  )

  it.effect("registers secrets for redaction and never stores them in the key file", () =>
    Effect.gen(function* () {
      const vault = yield* setup()
      yield* vault.put({ label: "API key", provider: "test", value: SECRET })

      expect(redactString(`the token is ${SECRET} today`)).toBe("the token is [REDACTED] today")
      expect(redactString("nothing secret here")).toBe("nothing secret here")

      const global = yield* Global.Service
      const keyFile = yield* Effect.promise(() => fs.readFile(path.join(global.state, "vault", "key.json"), "utf8"))
      expect(keyFile).not.toContain(SECRET)
      expect((JSON.parse(keyFile) as Record<string, unknown>).wrapped).toBe(process.platform === "win32" ? "dpapi" : "file")
    }),
  )

  it.effect("fails startup when the vault key cannot be read instead of silently creating a replacement", () =>
    Effect.gen(function* () {
      const directory = (yield* tmpdirScoped("opencode-vault-key-")).path
      const global = Global.make({
        home: directory,
        data: path.join(directory, "data"),
        cache: path.join(directory, "cache"),
        config: path.join(directory, "config"),
        state: path.join(directory, "state"),
        tmp: path.join(directory, "tmp"),
        bin: path.join(directory, "bin"),
        log: path.join(directory, "log"),
        repos: path.join(directory, "repos"),
      })
      yield* Effect.promise(() => fs.mkdir(path.join(global.state, "vault", "key.json"), { recursive: true }))
      const isolated = AppNodeBuilder.build(
        LayerNode.group([Database.node, Bus.node, Global.node, Vault.node]),
        [Bus.node.replace(Bus.configured({ persist: true })), Global.node.replace(Layer.succeed(Global.Service, Global.Service.of(global)))],
      )
      const result = yield* Layer.build(Layer.fresh(isolated)).pipe(Effect.exit)

      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") expect(Cause.pretty(result.cause)).toContain("Vault key could not be read")
    }),
  )

  it.effect("tampered ciphertext fails to resolve", () =>
    Effect.gen(function* () {
      const vault = yield* setup()
      const entry = yield* vault.put({ label: "API key", provider: "test", value: SECRET })

      const db = (yield* Database.Service).db
      const row = yield* db.select().from(VaultTable).where(eq(VaultTable.id, entry.id)).get().pipe(Effect.orDie)
      const flipped = Buffer.from(row!.ciphertext, "base64")
      flipped[0] = (flipped[0] ?? 0) ^ 0xff
      yield* db
        .update(VaultTable)
        .set({ ciphertext: flipped.toString("base64") })
        .where(eq(VaultTable.id, entry.id))
        .run()
        .pipe(Effect.orDie)

      const error = yield* vault.resolve(entry.id).pipe(Effect.flip)
      expect(error).toBeInstanceOf(Vault.InvalidError)
    }),
  )

  it.effect("separate entries seal independently", () =>
    Effect.gen(function* () {
      const vault = yield* setup()
      const a = yield* vault.put({ label: "A", provider: "test", value: "alpha-secret-value-1111111111" })
      const b = yield* vault.put({ label: "B", provider: "test", value: "bravo-secret-value-2222222222" })

      expect(a.id).not.toBe(b.id)
      expect(yield* vault.resolve(a.id)).toBe("alpha-secret-value-1111111111")
      expect(yield* vault.resolve(b.id)).toBe("bravo-secret-value-2222222222")
    }),
  )
})
