export * as Connector from "./connector.js"

import { Context, DateTime, Deferred, Effect, Exit, Fiber, Layer, Option, Schema } from "effect"
import { Connector as ConnectorSchema } from "@opencode/schema/connector"
import { Bus } from "./bus.js"
import { KV } from "./kv.js"
import { Vault } from "./vault.js"
import { GoogleConnector } from "./connector/google.js"
import { OauthLoopback } from "./oauth/loopback.js"
import { randomBytes } from "node:crypto"
import { HttpClient, HttpClientRequest } from "effect/http"
import { makeGlobalNode, Node } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { httpClient } from "@opencode/util/effect/app-node-platform"

export const ProviderID = ConnectorSchema.ProviderID
export type ProviderID = typeof ProviderID.Type

export const Status = ConnectorSchema.Status
export type Status = typeof Status.Type

export const ConnectInput = ConnectorSchema.ConnectInput
export type ConnectInput = ConnectorSchema.ConnectInput

export const BeginResult = ConnectorSchema.BeginResult
export type BeginResult = typeof BeginResult.Type

export const Health = ConnectorSchema.Health
export type Health = typeof Health.Type

export const Event = ConnectorSchema.Event

export class InvalidError extends Schema.TaggedError<InvalidError>()("Connector.InvalidError", {
  message: Schema.String,
}) {}

type StoredState = {
  readonly state: ConnectorSchema.State
  readonly account?: string
  readonly error?: string
  readonly connectedAt?: number
  readonly vault?: {
    readonly clientID?: string
    readonly clientSecret?: string
    readonly refresh?: string
  }
}

const StoredSchema = Schema.Struct({
  state: ConnectorSchema.State,
  account: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  connectedAt: Schema.optional(Schema.Number),
  vault: Schema.optional(
    Schema.Struct({
      clientID: Schema.optional(Schema.String),
      clientSecret: Schema.optional(Schema.String),
      refresh: Schema.optional(Schema.String),
    }),
  ),
})

const decodeStored = Schema.decodeUnknownOption(StoredSchema)

export interface Interface {
  /** Current connection state for a provider (memory-only access tokens are never part of it). */
  readonly status: (provider: ProviderID) => Effect.Effect<Status>
  /** Stores the OAuth client credentials and returns the Google authorization URL to open. */
  readonly beginConnect: (
    provider: ProviderID,
    input: ConnectInput,
  ) => Effect.Effect<BeginResult, InvalidError>
  /** Cancels a pending browser sign-in, if any. */
  readonly cancelConnect: (provider: ProviderID) => Effect.Effect<void>
  /** Revokes the grant (best effort), deletes every vault secret, and returns to disconnected. */
  readonly disconnect: (provider: ProviderID) => Effect.Effect<void>
  /** Live check: refreshes if needed and calls Google's userinfo endpoint. */
  readonly health: (provider: ProviderID) => Effect.Effect<Health>
  /** A valid Google access token from memory, refreshed when expired. Daemon-internal. */
  readonly accessToken: (provider: ProviderID) => Effect.Effect<string, InvalidError>
  /** One Google API call returning parsed JSON. */
  readonly call: (
    provider: ProviderID,
    base: GoogleConnector.ServiceBase,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: Schema.Json,
  ) => Effect.Effect<Schema.Json, InvalidError>
  /** A raw Google API download (Drive media), bounded by the caller. */
  readonly download: (
    provider: ProviderID,
    base: GoogleConnector.ServiceBase,
    path: string,
  ) => Effect.Effect<Uint8Array, InvalidError>
  /** Multipart upload of a metadata JSON part plus a text body (Drive uploadType=multipart). */
  readonly upload: (
    provider: ProviderID,
    base: GoogleConnector.ServiceBase,
    path: string,
    metadata: Schema.Json,
    content: string,
    contentType: string,
  ) => Effect.Effect<Schema.Json, InvalidError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Connector") {}

const LABELS = {
  clientID: "google_client_id",
  clientSecret: "google_client_secret",
  refresh: "google_refresh_token",
} as const

const CONNECT_TIMEOUT = "5 minutes"

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const kv = yield* KV.Service
    const vault = yield* Vault.Service
    const http = yield* HttpClient.HttpClient
    const scope = yield* Effect.scope
    const runFork = Effect.runForkWith(yield* Effect.context<never>())

    const pending = new Map<ProviderID, Fiber.Fiber<Status, InvalidError>>()
    const refreshing = new Map<ProviderID, Deferred.Deferred<string, InvalidError>>()
    const accessCache = new Map<ProviderID, { readonly token: string; readonly expiresAt: number }>()

    const keyOf = (provider: ProviderID) => `connector.${provider}.state`

    const readState = Effect.fnUntraced(function* (provider: ProviderID) {
      const raw = yield* kv.get(keyOf(provider))

      return raw === undefined ? undefined : Option.getOrUndefined(decodeStored(raw))
    })

    const writeState = (provider: ProviderID, state: StoredState) =>
      kv.set(keyOf(provider), JSON.parse(JSON.stringify(state)) as KV.Value).pipe(
        Effect.andThen(
          bus.publish(Event.Updated, { provider }, { global: true }).pipe(Effect.ignore),
        ),
      )

    const toStatus = (provider: ProviderID, stored: StoredState | undefined): Status => ({
      provider,
      state: pending.has(provider) ? "connecting" : (stored?.state ?? "disconnected"),
      account: stored?.account,
      error: stored?.error,
      connectedAt: stored?.connectedAt === undefined ? undefined : DateTime.makeUnsafe(stored.connectedAt),
    })

    const status = Effect.fn("Connector.status")(function* (provider: ProviderID) {
      return toStatus(provider, yield* readState(provider))
    })

    const vaultIDsOf = (stored: StoredState | undefined) => stored?.vault

    const vaultResolve = (id: string | undefined): Effect.Effect<string | undefined, never> =>
      id === undefined
        ? Effect.succeed(undefined)
        : vault.resolve(id as Vault.ID).pipe(
            Effect.option,
            Effect.map((value) => (value._tag === "Some" ? value.value : undefined)),
          )

    const credentialsOf = Effect.fnUntraced(function* (provider: ProviderID) {
      const stored = yield* readState(provider)
      const ids = vaultIDsOf(stored)

      const clientID = yield* vaultResolve(ids?.clientID)
      const clientSecret = yield* vaultResolve(ids?.clientSecret)
      const refresh = yield* vaultResolve(ids?.refresh)

      if (!clientID || !clientSecret) {
        return yield* new InvalidError({ message: "Google is not connected. Connect it in Settings first." })
      }

      return { clientID, clientSecret, refresh }
    })

    const accessToken = Effect.fn("Connector.accessToken")(function* (provider: ProviderID) {
      const cached = accessCache.get(provider)
      if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token

      const inflight = refreshing.get(provider)
      if (inflight) return yield* Deferred.await(inflight)

      const deferred = yield* Deferred.make<string, InvalidError>()
      refreshing.set(provider, deferred)

      const refresh = Effect.gen(function* () {
        const credentials = yield* credentialsOf(provider)
        if (!credentials.refresh) {
          return yield* new InvalidError({ message: "Google is not connected. Connect it in Settings first." })
        }
        const result = yield* GoogleConnector.refreshAccessToken(http, {
          refreshToken: credentials.refresh,
          credentials,
        }).pipe(Effect.mapError(() => new InvalidError({ message: "Couldn't reach Google. Check your connection and try again." })))

        if (!result.tokens.accessToken) {
          if (result.tokens.error?.includes("invalid_grant") || result.tokens.error?.includes("revoked")) {
            accessCache.delete(provider)
            const stored = yield* readState(provider)
            yield* writeState(provider, {
              state: "error",
              error: "Google access was revoked. Reconnect Google in Settings.",
              vault: stored?.vault,
            })
            return yield* new InvalidError({ message: "Google access was revoked. Reconnect Google in Settings." })
          }
          return yield* new InvalidError({ message: result.tokens.error ?? "Google token refresh failed" })
        }

        const token = result.tokens.accessToken
        accessCache.set(provider, {
          token,
          expiresAt: Date.now() + (result.tokens.expiresIn ?? 3600) * 1000,
        })

        return token
      })

      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const result = yield* Effect.exit(restore(refresh))
          refreshing.delete(provider)
          yield* Exit.isSuccess(result)
            ? Deferred.succeed(deferred, result.value)
            : Deferred.failCause(deferred, result.cause)
          return yield* result
        }),
      )
    })

    const beginConnect = Effect.fn("Connector.beginConnect")(function* (provider: ProviderID, input: ConnectInput) {
      if (pending.has(provider)) return yield* new InvalidError({ message: "A Google sign-in is already in progress" })
      const credentials = GoogleConnector.parseClientCredentials(input)
      if (!credentials) {
        return yield* new InvalidError({
          message: "Provide a Desktop OAuth client: paste the client_secret.json contents, or the client ID and secret",
        })
      }

      const idEntry = yield* vault
        .put({ label: LABELS.clientID, provider, value: credentials.clientID })
        .pipe(Effect.mapError((error) => new InvalidError({ message: error.message })))
      const secretEntry = yield* vault
        .put({ label: LABELS.clientSecret, provider, value: credentials.clientSecret })
        .pipe(Effect.mapError((error) => new InvalidError({ message: error.message })))

      const prior = yield* readState(provider)
      yield* writeState(provider, {
        state: "connecting",
        vault: { clientID: idEntry.id, clientSecret: secretEntry.id, refresh: prior?.vault?.refresh },
      })

      const pkce = yield* OauthLoopback.pkce()
      const oauthState = randomBytes(16).toString("hex")
      const codeDeferred = yield* Deferred.make<string, Error>()
      const ready = yield* Deferred.make<string, Error>()
      let responseRef: import("node:http").ServerResponse | undefined

      const flow = Effect.gen(function* () {
        const { port } = yield* OauthLoopback.listenLoopback({
          port: 0,
          closeConnections: true,
          handler: (request, response) => {
            const url = new URL(request.url ?? "/", "http://127.0.0.1")
            if (url.pathname !== "/callback") {
              response.writeHead(404).end()
              return
            }
            responseRef = response
            const params = url.searchParams
            if (params.get("state") !== oauthState) {
              runFork(Deferred.fail(codeDeferred, new Error("Sign-in state mismatch — try connecting again")))
              return
            }
            const error = params.get("error_description") ?? params.get("error")
            const code = params.get("code")
            if (error || !code) {
              runFork(Deferred.fail(codeDeferred, new Error(error ?? "Google sign-in was cancelled")))
              return
            }
            runFork(Deferred.succeed(codeDeferred, code))
          },
        })
        const redirectURI = `http://127.0.0.1:${port}/callback`
        const authUrl = GoogleConnector.buildAuthURL({
          clientID: credentials.clientID,
          redirectURI,
          state: oauthState,
          challenge: pkce.challenge,
        })
        yield* Deferred.succeed(ready, authUrl)

        const code = yield* Deferred.await(codeDeferred).pipe(
          Effect.timeoutOrElse({
            duration: CONNECT_TIMEOUT,
            orElse: () => Effect.fail(new Error("Google sign-in timed out. Try connecting again.")),
          }),
        )

        const result = yield* GoogleConnector.exchangeCode(http, {
          code,
          verifier: pkce.verifier,
          credentials,
          redirectURI,
        }).pipe(Effect.mapError(() => new InvalidError({ message: "Couldn't reach Google. Check your connection and try again." })))

        if (!result.tokens.accessToken) {
          return yield* new InvalidError({ message: result.tokens.error ?? "Google sign-in failed" })
        }
        if (!result.tokens.refreshToken && !prior?.vault?.refresh) {
          return yield* new InvalidError({
            message: "Google did not return a refresh token. Revoke Photon's access at myaccount.google.com/permissions and try again.",
          })
        }

        let refreshID = prior?.vault?.refresh
        if (result.tokens.refreshToken) {
          const refreshEntry = yield* vault
            .put({ label: LABELS.refresh, provider, value: result.tokens.refreshToken })
            .pipe(Effect.mapError((error) => new InvalidError({ message: error.message })))
          refreshID = refreshEntry.id
        }

        accessCache.set(provider, {
          token: result.tokens.accessToken,
          expiresAt: Date.now() + (result.tokens.expiresIn ?? 3600) * 1000,
        })

        const account =
          (yield* GoogleConnector.fetchAccountEmail(http, result.tokens.accessToken).pipe(Effect.orElseSucceed(() => undefined))) ??
          GoogleConnector.decodeIdTokenEmail(result.tokens.idToken)

        yield* writeState(provider, {
          state: "connected",
          account,
          connectedAt: Date.now(),
          vault: { clientID: idEntry.id, clientSecret: secretEntry.id, refresh: refreshID },
        })
        yield* OauthLoopback.answer(responseRef, "Google")
        pending.delete(provider)

        return toStatus(provider, yield* readState(provider))
      })

      const guarded = flow.pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            const message = error instanceof Error ? error.message : String(error)
            yield* writeState(provider, {
              state: "error",
              error: message,
              vault: { clientID: idEntry.id, clientSecret: secretEntry.id, refresh: prior?.vault?.refresh },
            })
            yield* OauthLoopback.answer(responseRef, "Google", message)
            pending.delete(provider)
            return yield* new InvalidError({ message })
          }),
        ),
        Effect.onInterrupt(() =>
          Effect.gen(function* () {
            pending.delete(provider)
            const current = yield* readState(provider)
            if (current?.state === "connecting") {
              yield* writeState(provider, { state: "disconnected", vault: current.vault })
            }
          }),
        ),
      )

      const fiber = yield* Effect.forkIn(Effect.scoped(guarded), scope)
      pending.set(provider, fiber as Fiber.Fiber<Status, InvalidError>)

      const authUrl = yield* Deferred.await(ready).pipe(
        Effect.timeoutOrElse({
          duration: "15 seconds",
          orElse: () => Effect.fail(new InvalidError({ message: "Couldn't start Google sign-in" })),
        }),
        Effect.mapError((error) => (error instanceof InvalidError ? error : new InvalidError({ message: error.message }))),
      )

      return { authUrl }
    })

    const cancelConnect = Effect.fn("Connector.cancelConnect")(function* (provider: ProviderID) {
      const fiber = pending.get(provider)
      if (!fiber) return
      yield* Fiber.interrupt(fiber)
      pending.delete(provider)
    })

    const disconnect = Effect.fn("Connector.disconnect")(function* (provider: ProviderID) {
      yield* cancelConnect(provider)

      const stored = yield* readState(provider)
      const refresh = yield* vaultResolve(stored?.vault?.refresh)
      if (refresh !== undefined) yield* GoogleConnector.revokeToken(http, refresh)

      const ids = [stored?.vault?.clientID, stored?.vault?.clientSecret, stored?.vault?.refresh].filter(
        (id): id is string => id !== undefined,
      )
      // Fall back to label lookup for entries written before their ids were recorded.
      const listed = yield* vault.list()
      for (const entry of listed) {
        if (entry.provider === provider && !ids.includes(entry.id)) ids.push(entry.id)
      }
      for (const id of ids) {
        yield* vault.remove(id as Vault.ID).pipe(Effect.ignore)
      }

      accessCache.delete(provider)
      yield* kv.remove(keyOf(provider))
      yield* bus.publish(Event.Updated, { provider }, { global: true }).pipe(Effect.ignore)
    })

    const health = Effect.fn("Connector.health")(function* (provider: ProviderID) {
      const stored = yield* readState(provider)
      if (!stored || stored.state !== "connected") {
        return { provider, ok: false, error: stored?.error ?? "Not connected" } satisfies Health
      }
      const token = yield* Effect.exit(accessToken(provider))
      if (Exit.isFailure(token)) {
        return { provider, ok: false, error: "Google access was revoked or expired" } satisfies Health
      }
      const email = yield* GoogleConnector.fetchAccountEmail(http, token.value).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      return { provider, ok: true, account: email } satisfies Health
    })

    const call = Effect.fn("Connector.call")(function* (
      provider: ProviderID,
      base: GoogleConnector.ServiceBase,
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      pathWithQuery: string,
      body?: Schema.Json,
    ) {
      const attempt = (token: string) => {
        const url = `${GoogleConnector.BASES[base]}${pathWithQuery}`
        const encode = (request: HttpClientRequest.HttpClientRequest) =>
          request.pipe(HttpClientRequest.setHeader("Authorization", `Bearer ${token}`))
        const send = (request: HttpClientRequest.HttpClientRequest) =>
          http.execute(encode(request)).pipe(
            Effect.mapError(() => new InvalidError({ message: "Couldn't reach Google. Check your connection and try again." })),
          )
        const withBody = (request: HttpClientRequest.HttpClientRequest) =>
          body === undefined ? request : request.pipe(HttpClientRequest.bodyJsonUnsafe(body))

        switch (method) {
          case "GET":
            return send(HttpClientRequest.get(url))
          case "POST":
            return send(withBody(HttpClientRequest.post(url)))
          case "PUT":
            return send(withBody(HttpClientRequest.put(url)))
          case "PATCH":
            return send(withBody(HttpClientRequest.patch(url)))
          case "DELETE":
            return send(HttpClientRequest.delete(url))
        }
      }

      let token = yield* accessToken(provider)
      let response = yield* attempt(token)
      if (response.status === 401) {
        accessCache.delete(provider)
        token = yield* accessToken(provider)
        response = yield* attempt(token)
      }
      const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""))
      if (response.status >= 400) {
        let message = text.slice(0, 300)
        try {
          const parsed = JSON.parse(text) as { error?: { message?: unknown } }
          if (typeof parsed.error?.message === "string") message = parsed.error.message
        } catch {
          // keep the sliced body as the message
        }
        return yield* new InvalidError({ message: `Google API ${method} ${pathWithQuery} failed (${response.status}): ${message}` })
      }
      if (!text) return null as Schema.Json
      try {
        return JSON.parse(text) as Schema.Json
      } catch {
        return text as Schema.Json
      }
    })

    const download = Effect.fn("Connector.download")(function* (provider: ProviderID, base: GoogleConnector.ServiceBase, pathWithQuery: string) {
      const attempt = (token: string) =>
        http
          .execute(
            HttpClientRequest.get(`${GoogleConnector.BASES[base]}${pathWithQuery}`).pipe(
              HttpClientRequest.setHeader("Authorization", `Bearer ${token}`),
            ),
          )
          .pipe(Effect.mapError(() => new InvalidError({ message: "Couldn't reach Google. Check your connection and try again." })))

      let token = yield* accessToken(provider)
      let response = yield* attempt(token)
      if (response.status === 401) {
        accessCache.delete(provider)
        token = yield* accessToken(provider)
        response = yield* attempt(token)
      }
      if (response.status >= 400) {
        return yield* new InvalidError({ message: `Google API download failed (${response.status})` })
      }

      return yield* response.arrayBuffer.pipe(
        Effect.map((buffer) => new Uint8Array(buffer)),
        Effect.mapError(() => new InvalidError({ message: "Google download could not be read" })),
      )
    })

    const upload = Effect.fn("Connector.upload")(function* (
      provider: ProviderID,
      base: GoogleConnector.ServiceBase,
      pathWithQuery: string,
      metadata: Schema.Json,
      content: string,
      contentType: string,
    ) {
      const boundary = "photon_boundary_9f27c1"
      const body = [
        `--${boundary}`,
        "Content-Type: application/json; charset=UTF-8",
        "",
        JSON.stringify(metadata),
        `--${boundary}`,
        `Content-Type: ${contentType}`,
        "",
        content,
        `--${boundary}--`,
        "",
      ].join("\r\n")

      const attempt = (token: string) =>
        http
          .execute(
            HttpClientRequest.post(`${GoogleConnector.BASES[base]}${pathWithQuery}`).pipe(
              HttpClientRequest.setHeader("Authorization", `Bearer ${token}`),
              HttpClientRequest.bodyText(body, `multipart/related; boundary=${boundary}`),
            ),
          )
          .pipe(Effect.mapError(() => new InvalidError({ message: "Couldn't reach Google. Check your connection and try again." })))

      let token = yield* accessToken(provider)
      let response = yield* attempt(token)
      if (response.status === 401) {
        accessCache.delete(provider)
        token = yield* accessToken(provider)
        response = yield* attempt(token)
      }
      const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""))
      if (response.status >= 400) {
        return yield* new InvalidError({ message: `Google API upload failed (${response.status}): ${text.slice(0, 300)}` })
      }
      try {
        return JSON.parse(text) as Schema.Json
      } catch {
        return text as Schema.Json
      }
    })

    return Service.of({ status, beginConnect, cancelConnect, disconnect, health, accessToken, call, download, upload })
  }),
)

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = makeGlobalNode({
  service: Service,
  layer,
  deps: [Bus.node, KV.node, Vault.node, httpClient],
})
