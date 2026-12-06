import { Vault } from "@opencode/core/vault"
import { InvalidRequestError, VaultNotFoundError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiSchema } from "effect/http-api"

/** `vault.*` in the `server.experimental` group. No resolve handler exists by design. */
export const makeVault = Effect.gen(function* () {
  const vault = yield* Vault.Service

  const managed = <A>(effect: Effect.Effect<A, Vault.NotFoundError | Vault.InvalidError>) =>
    effect.pipe(
      Effect.catchTags({
        "Vault.NotFoundError": (error) =>
          Effect.fail(new VaultNotFoundError({ entryID: error.entryID, message: error.message })),
        "Vault.InvalidError": (error) => Effect.fail(new InvalidRequestError({ message: error.message, kind: "vault" })),
      }),
    )

  return {
    list: (): Effect.Effect<{ data: Vault.Info[] }, never, never> =>
      vault.list().pipe(Effect.map((data) => ({ data }))),
    put: (
      payload: Vault.PutInput,
    ): Effect.Effect<{ data: Vault.Info }, VaultNotFoundError | InvalidRequestError, never> =>
      managed(vault.put(payload).pipe(Effect.map((data) => ({ data })))),
    remove: (id: Vault.ID) => managed(vault.remove(id).pipe(Effect.as(HttpApiSchema.NoContent.make()))),
  }
})
