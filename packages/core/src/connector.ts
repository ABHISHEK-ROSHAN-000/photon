export * as Connector from "./connector.js"

import { Context, DateTime, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Semaphore } from "effect"
import { Connector as ConnectorSchema } from "@opencode/schema/connector"
import { Bus } from "./bus.js"
import { KV } from "./kv.js"
import { Vault } from "./vault.js"
import { GoogleConnector } from "./connector/google.js"
import { OAuthDesktopConnector } from "./oauth/desktop-connector.js"
import { HttpClient, HttpClientRequest } from "effect/http"
import { makeGlobalNode, Node } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { httpClient } from "@opencode/util/effect/app-node-platform"
import { collectBoundedResponseBody } from "./tool/http-body.js"
import { redactString } from "@opencode/util/redact"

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

interface PendingConnect {
  readonly ready: Deferred.Deferred<string, InvalidError>
  readonly started: Deferred.Deferred<void>
  readonly created: Vault.ID[]
  prior?: StoredState
  priorLoaded?: boolean
  authorization?: OAuthDesktopConnector.Authorization
  fiber?: Fiber.Fiber<Status, InvalidError>
  cancelled?: boolean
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
  /** A raw Google API download (Drive media), capped while the response is read. */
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

const MAX_API_RESPONSE_BYTES = 1024 * 1024
const MAX_DOWNLOAD_BYTES = 64 * 1024

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const kv = yield* KV.Service
    const vault = yield* Vault.Service
    const http = yield* HttpClient.HttpClient
    const scope = yield* Effect.scope

    const pending = new Map<ProviderID, PendingConnect>()
    const refreshing = new Map<ProviderID, Deferred.Deferred<string, InvalidError>>()
    const accessCache = new Map<ProviderID, { readonly token: string; readonly expiresAt: number }>()
    const generations = new Map<ProviderID, number>()
    const disconnecting = new Set<ProviderID>()
    const stateLock = Semaphore.makeUnsafe(1)

    const keyOf = (provider: ProviderID) => `connector.${provider}.state`

    const readState = Effect.fnUntraced(function* (provider: ProviderID) {
      const raw = yield* kv.get(keyOf(provider))

      return raw === undefined ? undefined : Option.getOrUndefined(decodeStored(raw))
    })

    const writeState = (provider: ProviderID, state: StoredState) =>
      kv.set(
        keyOf(provider),
        JSON.parse(JSON.stringify(state.error ? { ...state, error: redactString(state.error) } : state)) as KV.Value,
      ).pipe(
        Effect.andThen(
          bus.publish(Event.Updated, { provider }, { global: true }).pipe(Effect.ignore),
        ),
      )

    const notify = (provider: ProviderID) => bus.publish(Event.Updated, { provider }, { global: true }).pipe(Effect.ignore)

    const toStatus = (provider: ProviderID, stored: StoredState | undefined): Status => ({
      provider,
      state: pending.has(provider) ? "connecting" : (stored?.state ?? "disconnected"),
      account: stored?.account,
      error: stored?.error === undefined ? undefined : redactString(stored.error),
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
      if (disconnecting.has(provider)) {
        return yield* new InvalidError({ message: "Google is not connected. Connect it in Settings first." })
      }
      const cached = accessCache.get(provider)
      if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token

      const inflight = refreshing.get(provider)
      if (inflight) return yield* Deferred.await(inflight)

      const deferred = yield* Deferred.make<string, InvalidError>()
      refreshing.set(provider, deferred)
      const generation = generations.get(provider) ?? 0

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
            return yield* stateLock.withPermit(
              Effect.gen(function* () {
                if (generation !== (generations.get(provider) ?? 0) || disconnecting.has(provider)) {
                  return yield* new InvalidError({ message: "Google is not connected. Connect it in Settings first." })
                }
                const stored = yield* readState(provider)
                yield* writeState(provider, {
                  state: "error",
                  error: "Google access was revoked. Reconnect Google in Settings.",
                  vault: stored?.vault,
                })
                return yield* new InvalidError({ message: "Google access was revoked. Reconnect Google in Settings." })
              }),
            )
          }
          return yield* new InvalidError({ message: result.tokens.error ?? "Google token refresh failed" })
        }

        if (generation !== (generations.get(provider) ?? 0) || disconnecting.has(provider)) {
          return yield* new InvalidError({ message: "Google is not connected. Connect it in Settings first." })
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
          if (refreshing.get(provider) === deferred) refreshing.delete(provider)
          yield* Exit.isSuccess(result)
            ? Deferred.succeed(deferred, result.value)
            : Deferred.failCause(deferred, result.cause)
          return yield* result
        }),
      )
    })

    const beginConnect = Effect.fn("Connector.beginConnect")(function* (provider: ProviderID, input: ConnectInput) {
      if (disconnecting.has(provider))
        return yield* new InvalidError({ message: "Google is disconnecting. Try again when it finishes." })

      if (input.redirectURL !== undefined) {
        const redirectURL = input.redirectURL
        const flow = pending.get(provider)
        const authorization = flow?.authorization
        if (!authorization)
          return yield* new InvalidError({ message: "There is no Google sign-in waiting for a redirect URL" })
        return yield* authorization.acceptRedirect(redirectURL).pipe(
          Effect.mapError((error) => new InvalidError({ message: error.message })),
          Effect.as({ authUrl: authorization.authUrl }),
        )
      }

      if (pending.has(provider)) return yield* new InvalidError({ message: "A Google sign-in is already in progress" })
      const credentials = GoogleConnector.parseClientCredentials(input)
      if (!credentials) {
        return yield* new InvalidError({
          message: "Provide a Desktop OAuth client: paste the client_secret.json contents, or the client ID and secret",
        })
      }

      const ready = yield* Deferred.make<string, InvalidError>()
      const started = yield* Deferred.make<void>()
      const flow: PendingConnect = { ready, started, created: [] }
      pending.set(provider, flow)
      generations.set(provider, (generations.get(provider) ?? 0) + 1)
      accessCache.delete(provider)

      const run = Effect.gen(function* () {
        flow.prior = yield* readState(provider)
        flow.priorLoaded = true

        const clientID = Vault.ID.create()
        flow.created.push(clientID)
        const idEntry = yield* vault
          .put({ id: clientID, label: LABELS.clientID, provider, value: credentials.clientID })
          .pipe(Effect.mapError((error) => new InvalidError({ message: error.message })))
        const clientSecret = Vault.ID.create()
        flow.created.push(clientSecret)
        const secretEntry = yield* vault
          .put({ id: clientSecret, label: LABELS.clientSecret, provider, value: credentials.clientSecret })
          .pipe(Effect.mapError((error) => new InvalidError({ message: error.message })))

        yield* writeState(provider, {
          state: "connecting",
          vault: { clientID: idEntry.id, clientSecret: secretEntry.id, refresh: flow.prior?.vault?.refresh },
        })

        const authorization = yield* OAuthDesktopConnector.begin(GoogleConnector.OAUTH_PROVIDER, {
          clientID: credentials.clientID,
        })
        flow.authorization = authorization
        yield* Deferred.succeed(flow.ready, authorization.authUrl)

        const code = yield* authorization.code

        const result = yield* GoogleConnector.exchangeCode(http, {
          code,
          verifier: authorization.verifier,
          credentials,
          redirectURI: authorization.redirectURI,
        }).pipe(Effect.mapError(() => new InvalidError({ message: "Couldn't reach Google. Check your connection and try again." })))

        const accessToken = result.tokens.accessToken
        if (!accessToken) {
          return yield* new InvalidError({ message: result.tokens.error ?? "Google sign-in failed" })
        }
        if (!result.tokens.refreshToken && !flow.prior?.vault?.refresh) {
          return yield* new InvalidError({
            message: "Google did not return a refresh token. Revoke Photon's access at myaccount.google.com/permissions and try again.",
          })
        }

        let refreshID = flow.prior?.vault?.refresh
        if (result.tokens.refreshToken) {
          const refreshIDNew = Vault.ID.create()
          flow.created.push(refreshIDNew)
          const refreshEntry = yield* vault
            .put({ id: refreshIDNew, label: LABELS.refresh, provider, value: result.tokens.refreshToken })
            .pipe(Effect.mapError((error) => new InvalidError({ message: error.message })))
          refreshID = refreshEntry.id
        }

        const account =
          (yield* GoogleConnector.fetchAccountEmail(http, accessToken).pipe(Effect.orElseSucceed(() => undefined))) ??
          GoogleConnector.decodeIdTokenEmail(result.tokens.idToken)

        yield* Effect.uninterruptible(
          Effect.gen(function* () {
            yield* writeState(provider, {
              state: "connected",
              account,
              connectedAt: Date.now(),
              vault: { clientID: idEntry.id, clientSecret: secretEntry.id, refresh: refreshID },
            })
            accessCache.set(provider, {
              token: accessToken,
              expiresAt: Date.now() + (result.tokens.expiresIn ?? 3600) * 1000,
            })
            flow.created.length = 0
            pending.delete(provider)
            yield* notify(provider)
            yield* authorization.answer()
          }),
        )

        return toStatus(provider, yield* readState(provider))
      })

      const cleanup = Effect.suspend(() =>
        Effect.forEach(flow.created, (id) => vault.remove(id).pipe(Effect.ignore)).pipe(Effect.asVoid),
      )
      const guarded = run.pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            const failure = new InvalidError({
              message: redactString(error instanceof Error ? error.message : String(error)),
            })
            if (pending.get(provider) === flow) {
              yield* Effect.uninterruptible(
                Effect.gen(function* () {
                  yield* cleanup
                  if (flow.priorLoaded)
                    yield* writeState(provider, {
                      state: "error",
                      error: failure.message,
                      vault: flow.prior?.vault,
                    })
                  pending.delete(provider)
                  yield* notify(provider)
                  yield* Deferred.fail(flow.ready, failure)
                  if (flow.authorization) yield* flow.authorization.answer(failure.message)
                }),
              )
            } else {
              yield* cleanup
            }
            return yield* failure
          }),
        ),
        Effect.onInterrupt(() =>
          Effect.uninterruptible(
            Effect.gen(function* () {
              yield* cleanup
              if (pending.get(provider) !== flow) return
              if (flow.priorLoaded) {
                if (flow.prior) yield* writeState(provider, flow.prior)
                else yield* kv.remove(keyOf(provider))
              }
              pending.delete(provider)
              yield* notify(provider)
              yield* Deferred.fail(flow.ready, new InvalidError({ message: "Google sign-in was cancelled" }))
              if (flow.authorization) yield* flow.authorization.answer("Google sign-in was cancelled")
            }),
          ),
        ),
      )

      const fiber = yield* Effect.forkIn(Effect.scoped(guarded), scope)
      flow.fiber = fiber as Fiber.Fiber<Status, InvalidError>
      yield* Deferred.succeed(flow.started, undefined)
      if (flow.cancelled) yield* Fiber.interrupt(flow.fiber)

      const interruptFlow = () => (flow.fiber ? Fiber.interrupt(flow.fiber) : Effect.void)
      const authUrl = yield* Deferred.await(flow.ready).pipe(
        Effect.timeoutOrElse({
          duration: "15 seconds",
          orElse: () => Effect.fail(new InvalidError({ message: "Couldn't start Google sign-in" })),
        }),
        Effect.onError(interruptFlow),
        Effect.onInterrupt(interruptFlow),
      )

      return { authUrl }
    })

    const cancelConnect = Effect.fn("Connector.cancelConnect")(function* (provider: ProviderID) {
      const flow = pending.get(provider)
      if (!flow) return
      if (!flow.fiber) {
        flow.cancelled = true
        yield* Deferred.await(flow.started)
      }
      if (flow.fiber) yield* Fiber.interrupt(flow.fiber)
    })

    const disconnect = Effect.fn("Connector.disconnect")(function* (provider: ProviderID) {
      if (disconnecting.has(provider)) return

      yield* Effect.gen(function* () {
        disconnecting.add(provider)
        generations.set(provider, (generations.get(provider) ?? 0) + 1)
        accessCache.delete(provider)
        const inflight = refreshing.get(provider)
        if (inflight) {
          refreshing.delete(provider)
          yield* Deferred.fail(inflight, new InvalidError({ message: "Google is not connected. Connect it in Settings first." }))
        }

        yield* cancelConnect(provider)

        const stored = yield* stateLock.withPermit(readState(provider))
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

        yield* stateLock.withPermit(
          Effect.gen(function* () {
            yield* kv.remove(keyOf(provider))
            yield* notify(provider)
          }),
        )
      }).pipe(Effect.ensuring(Effect.sync(() => void disconnecting.delete(provider))))
    })

    const health = Effect.fn("Connector.health")(function* (provider: ProviderID) {
      const stored = yield* readState(provider)
      if (!stored || stored.state !== "connected") {
        return { provider, ok: false, error: stored?.error ? redactString(stored.error) : "Not connected" } satisfies Health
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
      const text = yield* collectBoundedResponseBody(
        response,
        MAX_API_RESPONSE_BYTES,
        () => new Error("Google API response exceeded its size limit"),
      ).pipe(
        Effect.map((bytes) => new TextDecoder().decode(bytes)),
        Effect.mapError(() => new InvalidError({ message: `Google API response exceeded ${MAX_API_RESPONSE_BYTES} bytes` })),
      )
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

      return yield* collectBoundedResponseBody(
        response,
        MAX_DOWNLOAD_BYTES,
        () => new Error("Google download exceeded its size limit"),
      ).pipe(
        Effect.mapError(() => new InvalidError({ message: `Google download exceeded ${MAX_DOWNLOAD_BYTES} bytes` })),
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
      const text = yield* collectBoundedResponseBody(
        response,
        MAX_API_RESPONSE_BYTES,
        () => new Error("Google API response exceeded its size limit"),
      ).pipe(
        Effect.map((bytes) => new TextDecoder().decode(bytes)),
        Effect.mapError(() => new InvalidError({ message: `Google API response exceeded ${MAX_API_RESPONSE_BYTES} bytes` })),
      )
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
