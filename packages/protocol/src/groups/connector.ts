import { Connector } from "@opencode/schema/connector"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const annotations = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({
    identifier: `experimental.connector.${identifier}`,
    summary,
    description: `${description} ${EXPERIMENTAL}`,
    transform: (operation) => ({ ...operation, tags: ["experimental"] }),
  })

const params = { provider: Connector.ProviderID }

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). No endpoint ever returns a token or secret. */
export const ConnectorEndpoints = [
  HttpApiEndpoint.get("connector.status", "/api/experimental/connector/:provider", {
    params,
    success: Schema.Struct({ data: Connector.Status }),
  }).annotateMerge(
    annotations("status", "Get connector status", "Current connection state for a provider. Never contains secrets."),
  ),
  HttpApiEndpoint.post("connector.connect", "/api/experimental/connector/:provider/connect", {
    params,
    payload: Connector.ConnectInput,
    success: Schema.Struct({ data: Connector.BeginResult }),
    error: [InvalidRequestError],
  }).annotateMerge(
    annotations(
      "connect",
      "Begin connector sign-in",
      "Store OAuth client credentials in the vault and return the browser authorization URL, or submit the copied redirect URL to complete a pending sign-in when loopback is unavailable.",
    ),
  ),
  HttpApiEndpoint.post("connector.cancel", "/api/experimental/connector/:provider/cancel", {
    params,
    success: HttpApiSchema.NoContent,
  }).annotateMerge(annotations("cancel", "Cancel connector sign-in", "Cancel a pending browser sign-in, if any.")),
  HttpApiEndpoint.post("connector.disconnect", "/api/experimental/connector/:provider/disconnect", {
    params,
    success: HttpApiSchema.NoContent,
  }).annotateMerge(
    annotations(
      "disconnect",
      "Disconnect connector",
      "Revoke the grant (best effort) and delete every vault secret for the provider.",
    ),
  ),
  HttpApiEndpoint.get("connector.health", "/api/experimental/connector/:provider/health", {
    params,
    success: Schema.Struct({ data: Connector.Health }),
  }).annotateMerge(
    annotations("health", "Connector health", "Live check: refreshes the access token if needed and calls Google's userinfo endpoint."),
  ),
] as const
