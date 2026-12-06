export * as Vault from "./vault.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { ascending } from "./identifier.js"
import { DateTimeUtcFromMillis, NonNegativeInt, optional, statics } from "./schema.js"

export const ID = Schema.String.check(Schema.isStartingWith("vault_")).pipe(
  Schema.brand("Vault.ID"),
  Schema.annotate({ identifier: "Vault.ID" }),
  statics((schema) => ({
    create: () => schema.make("vault_" + ascending()),
  })),
)
export type ID = typeof ID.Type

const Created = ephemeral({ type: "vault.created", schema: { entryID: ID } })
const Updated = ephemeral({ type: "vault.updated", schema: { entryID: ID } })
const Removed = ephemeral({ type: "vault.removed", schema: { entryID: ID } })

/**
 * Public metadata for a vault entry. Secret values are never part of any wire
 * shape: `put` accepts a value, every response returns metadata only, and
 * resolving a value is a daemon-internal operation with no endpoint.
 */
export const Info = Schema.Struct({
  id: ID,
  label: Schema.String.check(Schema.isMinLength(1)).annotate({ description: "Display name for the secret (e.g. Google refresh token)." }),
  provider: Schema.String.check(Schema.isMinLength(1)).annotate({ description: "Owning connector/provider key (e.g. google)." }),
  keyVersion: NonNegativeInt.annotate({ description: "Master-key version this entry was sealed with." }),
  time: Schema.Struct({ created: DateTimeUtcFromMillis, updated: DateTimeUtcFromMillis }),
}).annotate({ identifier: "Vault.Info" })
export interface Info extends Schema.Schema.Type<typeof Info> {}

export const PutInput = Schema.Struct({
  id: ID.pipe(optional),
  label: Schema.String.check(Schema.isMinLength(1)),
  provider: Schema.String.check(Schema.isMinLength(1)),
  value: Schema.String.check(Schema.isMinLength(1)).annotate({
    description: "Secret value to seal. Accepted on write only; never returned by any endpoint.",
  }),
}).annotate({ identifier: "Vault.PutInput" })
export interface PutInput extends Schema.Schema.Type<typeof PutInput> {}

export const Event = {
  Created,
  Updated,
  Removed,
  Definitions: inventory(Created, Updated, Removed),
}
