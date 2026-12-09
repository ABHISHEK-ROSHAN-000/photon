export * as GoogleConnector from "./google.js"

import { Effect } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { collectBoundedResponseBody } from "../tool/http-body.js"
import { OAuthDesktopConnector } from "../oauth/desktop-connector.js"

export const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
export const TOKEN_URL = "https://oauth2.googleapis.com/token"
export const REVOKE_URL = "https://oauth2.googleapis.com/revoke"
export const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
const MAX_USERINFO_RESPONSE_BYTES = 64 * 1024

export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/drive",
] as const

export const OAUTH_PROVIDER = {
  name: "Google",
  authorizationEndpoint: AUTH_URL,
  tokenEndpoint: TOKEN_URL,
  revokeEndpoint: REVOKE_URL,
  scopes: SCOPES,
  authorizationParameters: {
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  },
} satisfies OAuthDesktopConnector.Provider

/** External Google actions that always require approval and are blocked in unattended sessions. */
export const WRITE_TOOLS = [
  "gmail_draft",
  "gmail_send",
  "gmail_reply",
  "gmail_modify",
  "calendar_create",
  "calendar_delete",
  "drive_upload",
  "drive_download",
  "drive_create_folder",
  "drive_share",
  "drive_delete",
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
  return OAuthDesktopConnector.authorizationURL(OAUTH_PROVIDER, input)
}

export interface TokenResult {
  readonly accessToken?: string
  readonly refreshToken?: string
  readonly expiresIn?: number
  readonly idToken?: string
  readonly error?: string
}

export function decodeTokenText(text: string): TokenResult {
  return OAuthDesktopConnector.decodeTokenResponse(text)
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

export const exchangeCode = (
  http: HttpClient.HttpClient,
  input: { code: string; verifier: string; credentials: ClientCredentials; redirectURI: string },
) => OAuthDesktopConnector.exchangeCode(http, OAUTH_PROVIDER, input)

export const refreshAccessToken = (
  http: HttpClient.HttpClient,
  input: { refreshToken: string; credentials: ClientCredentials },
) => OAuthDesktopConnector.refreshAccessToken(http, OAUTH_PROVIDER, input)

export const revokeToken = (http: HttpClient.HttpClient, token: string) =>
  OAuthDesktopConnector.revokeToken(http, OAUTH_PROVIDER, token)

export const fetchAccountEmail = (http: HttpClient.HttpClient, accessToken: string) =>
  Effect.gen(function* () {
    const response = yield* http
      .execute(
        HttpClientRequest.get(USERINFO_URL).pipe(HttpClientRequest.setHeader("Authorization", `Bearer ${accessToken}`)),
      )
      .pipe(Effect.mapError(() => new Error("Couldn't reach Google. Check your connection and try again.")))
    if (response.status !== 200) return undefined
    const text = yield* collectBoundedResponseBody(
      response,
      MAX_USERINFO_RESPONSE_BYTES,
      () => new Error("Google account response exceeded its size limit"),
    ).pipe(Effect.map((bytes) => new TextDecoder().decode(bytes)))
    try {
      const parsed = JSON.parse(text) as { email?: unknown }
      return typeof parsed.email === "string" ? parsed.email : undefined
    } catch {
      return undefined
    }
  })
