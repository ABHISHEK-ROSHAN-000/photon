import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { Vault } from "@opencode/schema/vault"
import { Timestamps } from "../database/schema.sql.js"

export const VaultTable = sqliteTable("vault_entry", {
  id: text().$type<Vault.ID>().primaryKey(),
  label: text().notNull(),
  provider: text().notNull(),
  ciphertext: text().notNull(),
  nonce: text().notNull(),
  key_version: integer().notNull().default(0),
  ...Timestamps,
})
