import { Connector } from "@opencode/core/connector"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiSchema } from "effect/http-api"

/** `connector.*` in the `server.experimental` group. No handler ever returns a token or secret. */
export const makeConnector = Effect.gen(function* () {
  const connector = yield* Connector.Service

  const managed = <A>(effect: Effect.Effect<A, Connector.InvalidError>) =>
    effect.pipe(
      Effect.catchTag("Connector.InvalidError", (error) =>
        Effect.fail(new InvalidRequestError({ message: error.message, kind: "connector" })),
      ),
    )

  return {
    status: (provider: Connector.ProviderID) => connector.status(provider).pipe(Effect.map((data) => ({ data }))),
    connect: (provider: Connector.ProviderID, payload: Connector.ConnectInput) =>
      managed(connector.beginConnect(provider, payload).pipe(Effect.map((data) => ({ data })))),
    cancel: (provider: Connector.ProviderID) =>
      connector.cancelConnect(provider).pipe(Effect.as(HttpApiSchema.NoContent.make())),
    disconnect: (provider: Connector.ProviderID) =>
      connector.disconnect(provider).pipe(Effect.as(HttpApiSchema.NoContent.make())),
    health: (provider: Connector.ProviderID) => connector.health(provider).pipe(Effect.map((data) => ({ data }))),
  }
})
