import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Effect } from "effect"
import { EOL } from "node:os"
import { ServerConnection } from "../../../services/server-connection"

export const makeClient = Effect.fn("cli.routines.client")(function* () {
  const server = yield* ServerConnection.resolve()
  return OpenCode.make({ baseUrl: server.endpoint.url, headers: Service.headers(server.endpoint) })
})

export const call = <A>(request: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: (signal) => request(signal), catch: (cause) => cause })

export function report(error: unknown) {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + EOL)
  process.exitCode = 1
}

export function print(text: string) {
  process.stdout.write(text + EOL)
}
