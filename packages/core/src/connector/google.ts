export * as GoogleConnector from "./google.js"

import { Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

export const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
export const TOKEN_URL = "https://oauth2.googleapis.com/token"
export const REVOKE_URL = "https://oauth2.googleapis.com/revoke"
export const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"

export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/drive",
] as const

export const BASES = {
  gmail: "https://gmail.googleapis.com/gmail/v1",
  calendar: "https://www.googleapis.com/calendar/v3",
  drive: "https://www.googleapis.com/drive/v3",
  driveUpload: "https://www.googleapis.com/upload/drive/v3",
} as const
export type ServiceBase = keyof typeof BASES

export interface ClientCredentials {
  readonly clientID: string
  readonly clientSecret: string
}

/** Reads Desktop-app OAuth credentials from raw client_secret.json text, or plain id/secret fields. */
export function parseClientCredentials(input: {
  readonly clientJson?: string
  readonly clientID?: string
  readonly clientSecret?: string
}): ClientCredentials | undefined {
  if (input.clientJson) {
    try {
      const parsed = JSON.parse(input.clientJson) as {
        installed?: { client_id?: unknown; client_secret?: unknown }
        web?: { client_id?: unknown; client_secret?: unknown }
      }
      const source = parsed.installed ?? parsed.web
      if (typeof source?.client_id === "string" && source.client_id && typeof source.client_secret === "string" && source.client_secret) {
        return { clientID: source.client_id, clientSecret: source.client_secret }
      }
    } catch {
      return undefined
    }
    return undefined
  }
  if (input.clientID && input.clientSecret) return { clientID: input.clientID, clientSecret: input.clientSecret }

  return undefined
}

export function buildAuthURL(input: { clientID: string; redirectURI: string; state: string; challenge: string }) {
  const url = new URL(AUTH_URL)
  url.searchParams.set("client_id", input.clientID)
  url.searchParams.set("redirect_uri", input.redirectURI)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", SCOPES.join(" "))
  url.searchParams.set("state", input.state)
  url.searchParams.set("code_challenge", input.challenge)
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("access_type", "offline")
  url.searchParams.set("prompt", "consent")
  url.searchParams.set("include_granted_scopes", "true")

  return url.toString()
}

const TokenResponse = Schema.Struct({
  access_token: Schema.optional(Schema.String),
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(Schema.Number),
  id_token: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  error_description: Schema.optional(Schema.String),
})

export interface TokenResult {
  readonly accessToken?: string
  readonly refreshToken?: string
  readonly expiresIn?: number
  readonly idToken?: string
  readonly error?: string
}

const decodeTokens = Schema.decodeUnknownOption(Schema.toCodecJson(TokenResponse))

export function decodeTokenText(text: string): TokenResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { error: "unparseable token response" }
  }
  const decoded = Option.getOrUndefined(decodeTokens(parsed))
  if (!decoded) return { error: "unparseable token response" }

  return {
    accessToken: decoded.access_token,
    refreshToken: decoded.refresh_token,
    expiresIn: decoded.expires_in,
    idToken: decoded.id_token,
    error: decoded.error_description ?? decoded.error,
  }
}

export function decodeIdTokenEmail(idToken: string | undefined): string | undefined {
  if (!idToken) return undefined
  const payload = idToken.split(".")[1]
  if (!payload) return undefined

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown }
    return typeof parsed.email === "string" ? parsed.email : undefined
  } catch {
    return undefined
  }
}

const postToken = (http: HttpClient.HttpClient, form: Record<string, string>) =>
  Effect.gen(function* () {
    const response = yield* http
      .execute(HttpClientRequest.post(TOKEN_URL).pipe(HttpClientRequest.bodyUrlParams(form)))
      .pipe(Effect.mapError(() => new Error("Couldn't reach Google. Check your connection and try again.")))
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""))

    return { status: response.status, tokens: decodeTokenText(text) }
  })

export const exchangeCode = (
  http: HttpClient.HttpClient,
  input: { code: string; verifier: string; credentials: ClientCredentials; redirectURI: string },
) =>
  postToken(http, {
    grant_type: "authorization_code",
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectURI,
    client_id: input.credentials.clientID,
    client_secret: input.credentials.clientSecret,
  })

export const refreshAccessToken = (
  http: HttpClient.HttpClient,
  input: { refreshToken: string; credentials: ClientCredentials },
) =>
  postToken(http, {
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.credentials.clientID,
    client_secret: input.credentials.clientSecret,
  })

export const revokeToken = (http: HttpClient.HttpClient, token: string) =>
  http
    .execute(HttpClientRequest.post(REVOKE_URL).pipe(HttpClientRequest.bodyUrlParams({ token })))
    .pipe(Effect.asVoid, Effect.timeout("5 seconds"), Effect.ignore)

export const fetchAccountEmail = (http: HttpClient.HttpClient, accessToken: string) =>
  Effect.gen(function* () {
    const response = yield* http
      .execute(
        HttpClientRequest.get(USERINFO_URL).pipe(HttpClientRequest.setHeader("Authorization", `Bearer ${accessToken}`)),
      )
      .pipe(Effect.mapError(() => new Error("Couldn't reach Google. Check your connection and try again.")))
    if (response.status !== 200) return undefined
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""))
    try {
      const parsed = JSON.parse(text) as { email?: unknown }
      return typeof parsed.email === "string" ? parsed.email : undefined
    } catch {
      return undefined
    }
  })
