export * as Connector from "./connector.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { DateTimeUtcFromMillis, optional } from "./schema.js"

export const ProviderID = Schema.Literals(["google"]).annotate({ identifier: "Connector.ProviderID" })
export type ProviderID = typeof ProviderID.Type

export const State = Schema.Literals(["disconnected", "connecting", "connected", "error"]).annotate({
  identifier: "Connector.State",
})
export type State = typeof State.Type

const Updated = ephemeral({ type: "connector.updated", schema: { provider: ProviderID } })

export const Event = {
  Updated,
  Definitions: inventory(Updated),
}

/** Public connection state for one provider. Never contains secrets. */
export const Status = Schema.Struct({
  provider: ProviderID,
  state: State,
  account: Schema.String.pipe(optional).annotate({ description: "Connected account email, when known." }),
  error: Schema.String.pipe(optional),
  connectedAt: DateTimeUtcFromMillis.pipe(optional),
}).annotate({ identifier: "Connector.Status" })
export interface Status extends Schema.Schema.Type<typeof Status> {}

export const ConnectInput = Schema.Struct({
  clientJson: Schema.String.pipe(optional).annotate({
    description: "Raw contents of the OAuth client_secret.json file (Desktop app type). Alternative to clientID/clientSecret.",
  }),
  clientID: Schema.String.pipe(optional),
  clientSecret: Schema.String.pipe(optional),
  redirectURL: Schema.String.pipe(optional).annotate({
    description: "Full Google OAuth redirect URL copied from the browser when the loopback callback cannot reach this daemon.",
  }),
}).annotate({ identifier: "Connector.ConnectInput" })
export interface ConnectInput extends Schema.Schema.Type<typeof ConnectInput> {}

export const BeginResult = Schema.Struct({
  authUrl: Schema.String.annotate({
    description: "Google authorization URL to open in the browser. The loopback callback completes the connection.",
  }),
}).annotate({ identifier: "Connector.BeginResult" })
export interface BeginResult extends Schema.Schema.Type<typeof BeginResult> {}

export const Health = Schema.Struct({
  provider: ProviderID,
  ok: Schema.Boolean,
  account: Schema.String.pipe(optional),
  error: Schema.String.pipe(optional),
}).annotate({ identifier: "Connector.Health" })
export interface Health extends Schema.Schema.Type<typeof Health> {}
