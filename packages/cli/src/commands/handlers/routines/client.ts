import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Automation } from "@opencode/schema/automation"
import { Effect, Schema } from "effect"
import { EOL } from "node:os"
import { ServerConnection } from "../../../services/server-connection"

export const makeClient = Effect.fn("cli.routines.client")(function* () {
  const server = yield* ServerConnection.resolve()
  return OpenCode.make({ baseUrl: server.endpoint.url, headers: Service.headers(server.endpoint) })
})

export const call = <A>(request: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: (signal) => request(signal), catch: (cause) => cause })

/** The checked-in generated client predates clearLimits, so this update sends that field directly. */
export const updateWithClearLimits = (automationID: string, input: Automation.UpdateInput) =>
  Effect.gen(function* () {
    const server = yield* ServerConnection.resolve()
    const base = new URL(server.endpoint.url)
    if (!base.pathname.endsWith("/")) base.pathname += "/"
    const url = new URL(`api/experimental/automation/${encodeURIComponent(automationID)}`, base)
    const headers = new Headers(Service.headers(server.endpoint))
    headers.set("content-type", "application/json")
    const response = yield* Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch(url, {
          method: "PATCH",
          headers,
          body: JSON.stringify(input),
          signal,
        })
        if (!response.ok) {
          const body = await response.text()
          throw new Error(`Failed to update routine: ${body || `HTTP ${response.status} ${response.statusText}`}`)
        }
        return response.json()
      },
      catch: (cause) => cause,
    })
    return Schema.decodeUnknownSync(Schema.Struct({ data: Automation.Info }))(response).data
  })

export function report(error: unknown) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + EOL)
  process.exitCode = 1
}

export function print(text: string) {
  process.stdout.write(text + EOL)
}
