export * as OAuthDesktopConnector from "./desktop-connector.js"

import { Deferred, Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { ServerResponse } from "node:http"
import { randomBytes } from "node:crypto"
import { OauthLoopback } from "./loopback.js"
import { OauthRedirect } from "./redirect.js"
import { collectBoundedResponseBody } from "../tool/http-body.js"

const MAX_TOKEN_RESPONSE_BYTES = 64 * 1024

export interface Provider {
  readonly name: string
  readonly authorizationEndpoint: string
  readonly tokenEndpoint: string
  readonly revokeEndpoint?: string
  readonly callbackPath?: string
  readonly scopes: ReadonlyArray<string>
  readonly authorizationParameters?: Readonly<Record<string, string>>
  readonly tokenParameters?: Readonly<Record<string, string>>
}

export interface Authorization {
  readonly authUrl: string
  readonly state: string
  readonly verifier: string
  readonly redirectURI: string
  readonly code: Effect.Effect<string, Error>
  readonly acceptRedirect: (text: string) => Effect.Effect<void, Error>
  readonly answer: (error?: string) => Effect.Effect<void>
}

export interface Credentials {
  readonly clientID: string
  readonly clientSecret: string
}

const TokenResponse = Schema.Struct({
  access_token: Schema.optional(Schema.String),
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(Schema.Number),
  id_token: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  error_description: Schema.optional(Schema.String),
})

const decodeTokens = Schema.decodeUnknownOption(Schema.toCodecJson(TokenResponse))

export const begin = Effect.fnUntraced(function* (provider: Provider, input: { readonly clientID: string }) {
  const pkce = yield* OauthLoopback.pkce()
  const state = randomBytes(16).toString("hex")
  const code = yield* Deferred.make<string, Error>()
  const runFork = Effect.runForkWith(yield* Effect.context<never>())
  const callbackPath = provider.callbackPath ?? "/callback"
  let response: ServerResponse | undefined
  const { port } = yield* OauthLoopback.listenLoopback({
    port: 0,
    closeConnections: true,
    handler: (request, target) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1")
      if (url.pathname !== callbackPath) {
        target.writeHead(404).end()
        return
      }
      response = target
      if (url.searchParams.get("state") !== state) {
        runFork(Deferred.fail(code, new Error("Sign-in state mismatch — try connecting again")))
        return
      }
      const error = url.searchParams.get("error_description") ?? url.searchParams.get("error")
      const authorizationCode = url.searchParams.get("code")
      if (error || !authorizationCode) {
        runFork(Deferred.fail(code, new Error((error ?? `${provider.name} sign-in was cancelled`).slice(0, 512))))
        return
      }
      runFork(Deferred.succeed(code, authorizationCode))
    },
  })
  const redirectURI = `http://127.0.0.1:${port}${callbackPath}`

  return {
    authUrl: authorizationURL(provider, { clientID: input.clientID, redirectURI, state, challenge: pkce.challenge }),
    state,
    verifier: pkce.verifier,
    redirectURI,
    code: Deferred.await(code).pipe(
      Effect.timeoutOrElse({
        duration: "5 minutes",
        orElse: () => Effect.fail(new Error(`${provider.name} sign-in timed out. Try connecting again.`)),
      }),
    ),
    acceptRedirect: (text) => submitRedirect(text, state, redirectURI, code),
    answer: (error?: string) => OauthLoopback.answer(response, provider.name, error),
  } satisfies Authorization
})

export function authorizationURL(
  provider: Provider,
  input: { readonly clientID: string; readonly redirectURI: string; readonly state: string; readonly challenge: string },
) {
  const url = new URL(provider.authorizationEndpoint)
  for (const [key, value] of Object.entries(provider.authorizationParameters ?? {})) url.searchParams.set(key, value)
  url.searchParams.set("client_id", input.clientID)
  url.searchParams.set("redirect_uri", input.redirectURI)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", provider.scopes.join(" "))
  url.searchParams.set("state", input.state)
  url.searchParams.set("code_challenge", input.challenge)
  url.searchParams.set("code_challenge_method", "S256")
  return url.toString()
}

export function decodeTokenResponse(text: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { accessToken: undefined, refreshToken: undefined, expiresIn: undefined, idToken: undefined, error: "unparseable token response" }
  }
  const decoded = Option.getOrUndefined(decodeTokens(parsed))
  if (!decoded)
    return { accessToken: undefined, refreshToken: undefined, expiresIn: undefined, idToken: undefined, error: "unparseable token response" }

  return {
    accessToken: decoded.access_token,
    refreshToken: decoded.refresh_token,
    expiresIn: decoded.expires_in,
    idToken: decoded.id_token,
    error: decoded.error_description ?? decoded.error,
  }
}

export const exchangeCode = (
  http: HttpClient.HttpClient,
  provider: Provider,
  input: { readonly code: string; readonly verifier: string; readonly credentials: Credentials; readonly redirectURI: string },
) =>
  postToken(http, provider, {
    ...provider.tokenParameters,
    grant_type: "authorization_code",
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectURI,
    client_id: input.credentials.clientID,
    client_secret: input.credentials.clientSecret,
  })

export const refreshAccessToken = (
  http: HttpClient.HttpClient,
  provider: Provider,
  input: { readonly refreshToken: string; readonly credentials: Credentials },
) =>
  postToken(http, provider, {
    ...provider.tokenParameters,
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.credentials.clientID,
    client_secret: input.credentials.clientSecret,
  })

export const revokeToken = (http: HttpClient.HttpClient, provider: Provider, token: string) => {
  if (provider.revokeEndpoint === undefined) return Effect.void
  return http
    .execute(HttpClientRequest.post(provider.revokeEndpoint).pipe(HttpClientRequest.bodyUrlParams({ token })))
    .pipe(Effect.asVoid, Effect.timeout("5 seconds"), Effect.ignore)
}

const submitRedirect = (
  text: string,
  state: string,
  redirectURI: string,
  code: Deferred.Deferred<string, Error>,
) =>
  Effect.gen(function* () {
    const url = URL.parse(text.trim())
    if (!url) return yield* Effect.fail(new Error("Paste the full URL from the browser's address bar"))
    if (`${url.origin}${url.pathname}` !== redirectURI)
      return yield* Effect.fail(new Error("The pasted URL is not the redirect for this sign-in"))
    if (url.searchParams.get("state") !== state)
      return yield* Effect.fail(new Error("The sign-in state did not match; use the latest redirect URL"))
    const redirect = yield* OauthRedirect.pasted(url.toString(), state)
    if ("error" in redirect) {
      yield* Deferred.fail(code, new Error((redirect.error ?? "OAuth sign-in failed").slice(0, 512)))
      return
    }
    if (!(yield* Deferred.succeed(code, redirect.code)))
      return yield* Effect.fail(new Error("A sign-in response was already received"))
  })

const postToken = (http: HttpClient.HttpClient, provider: Provider, form: Record<string, string>) =>
  Effect.gen(function* () {
    const response = yield* http
      .execute(HttpClientRequest.post(provider.tokenEndpoint).pipe(HttpClientRequest.bodyUrlParams(form)))
      .pipe(Effect.mapError(() => new Error("Couldn't reach the OAuth provider. Check your connection and try again.")))
    const text = yield* collectBoundedResponseBody(
      response,
      MAX_TOKEN_RESPONSE_BYTES,
      () => new Error("OAuth token response exceeded its size limit"),
    ).pipe(Effect.map((bytes) => new TextDecoder().decode(bytes)))

    return { status: response.status, tokens: decodeTokenResponse(text) }
  })
