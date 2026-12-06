import { Vault } from "@opencode/schema/vault"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError, VaultNotFoundError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const errors = [VaultNotFoundError, InvalidRequestError] as const
const params = { entryID: Vault.ID }
const annotations = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({
    identifier: `experimental.vault.${identifier}`,
    summary,
    description: `${description} ${EXPERIMENTAL}`,
    transform: (operation) => ({ ...operation, tags: ["experimental"] }),
  })

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). Deliberately has no resolve endpoint: values never leave the daemon. */
export const VaultEndpoints = [
  HttpApiEndpoint.get("vault.list", "/api/experimental/vault", {
    success: Schema.Struct({ data: Schema.Array(Vault.Info) }),
  }).annotateMerge(annotations("list", "List vault entries", "List vault entry metadata, oldest first. Secret values are never included.")),
  HttpApiEndpoint.post("vault.put", "/api/experimental/vault", {
    payload: Vault.PutInput,
    success: Schema.Struct({ data: Vault.Info }),
    error: [VaultNotFoundError, InvalidRequestError],
  }).annotateMerge(annotations("put", "Put vault entry", "Seal a secret value into the vault, creating or replacing the entry. Returns metadata only.")),
  HttpApiEndpoint.post("vault.remove", "/api/experimental/vault/:entryID/remove", {
    params,
    success: HttpApiSchema.NoContent,
    error: errors,
  }).annotateMerge(annotations("remove", "Remove vault entry", "Delete a vault entry and its sealed secret.")),

] as const
