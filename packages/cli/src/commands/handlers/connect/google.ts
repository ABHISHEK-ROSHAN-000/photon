import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "../routines/client"

function openBrowser(url: string) {
  const command =
    process.platform === "win32"
      ? ["cmd", "/c", "start", "", url]
      : process.platform === "darwin"
        ? ["open", url]
        : ["xdg-open", url]
  const proc = Bun.spawn(command, { stdout: "ignore", stderr: "ignore", stdin: "ignore" })
  void proc.exited
}

const waitForOutcome = (client: ReturnType<typeof makeClient> extends Effect.Effect<infer A, infer _E, infer _R> ? A : never) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 150; attempt++) {
      yield* Effect.sleep("2 seconds")
      const status = yield* call((signal) => client.experimental.connector.status({ provider: "google" }, { signal }))
      if (status.state === "connected") {
        print(`Connected${status.account ? ` as ${status.account}` : ""}.`)
        return
      }
      if (status.state === "error") {
        return yield* Effect.fail(new Error(status.error ?? "Google sign-in failed"))
      }
      if (status.state === "disconnected") {
        return yield* Effect.fail(new Error("Google sign-in was cancelled"))
      }
    }
    return yield* Effect.fail(new Error("Timed out waiting for Google sign-in. Try again with: photon connect google"))
  })

const handler = Effect.fn("cli.connect.google")(function* (input: Runtime.Input<typeof Commands.commands.connect.commands.google>) {
  const client = yield* makeClient()
  const file = Option.getOrUndefined(input.file)
  const clientID = Option.getOrUndefined(input.clientID)
  const clientSecret = Option.getOrUndefined(input.clientSecret)

  let clientJson: string | undefined
  if (file) {
    clientJson = yield* Effect.tryPromise({
      try: () => Bun.file(file).text(),
      catch: (cause) => new Error(`Couldn't read ${file}: ${cause instanceof Error ? cause.message : String(cause)}`),
    })
  }

  if (!clientJson && !(clientID && clientSecret)) {
    return yield* Effect.fail(
      new Error(
        "Provide --file <client_secret.json>, or --client-id and --client-secret. Create a Desktop app OAuth client in Google Cloud Console (APIs & Services → Credentials).",
      ),
    )
  }

  const result = yield* call((signal) =>
    client.experimental.connector.connect(
      { provider: "google", ...(clientJson ? { clientJson } : { clientID, clientSecret }) },
      { signal },
    ),
  )

  print("Opening Google sign-in in your browser…")
  print("If Google shows an unverified-app warning, choose Advanced and continue — that is expected for your own OAuth client.")
  print(result.authUrl)
  openBrowser(result.authUrl)

  yield* waitForOutcome(client)
})

export default Runtime.handler(Commands.commands.connect.commands.google, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
