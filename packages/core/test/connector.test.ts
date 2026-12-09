import { describe, expect } from "bun:test"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Bot } from "@opencode/core/bot"
import { Bus } from "@opencode/core/bus"
import { Connector } from "@opencode/core/connector"
import { GoogleConnector } from "@opencode/core/connector/google"
import { Database } from "@opencode/core/database/database"
import { KV } from "@opencode/core/kv"
import { OAuthDesktopConnector } from "@opencode/core/oauth/desktop-connector"
import { Vault } from "@opencode/core/vault"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { httpClient } from "@opencode/util/effect/app-node-platform"
import { testEffect } from "./lib/effect"

const CLIENT_JSON = JSON.stringify({
  installed: {
    client_id: "test-client-id",
    client_secret: "test-client-secret",
    auth_uri: "https://accounts.google.com/o/oauth2/auth",
  },
})

interface FakeGoogle {
  readonly requests: string[]
  tokenResponse: { status: number; body: unknown }
  userinfoStatus: number
  tokenGate?: { readonly requested: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }
  apiResponse?: Response
}

const fake: FakeGoogle = {
  requests: [],
  tokenResponse: { status: 200, body: { access_token: "access-token-1", expires_in: 3600 } },
  userinfoStatus: 200,
}

function resetFake() {
  fake.requests.length = 0
  fake.tokenResponse = { status: 200, body: { access_token: "access-token-1", expires_in: 3600 } }
  fake.userinfoStatus = 200
  fake.tokenGate = undefined
  fake.apiResponse = undefined
}

const fakeHttp = HttpClient.make((request: HttpClientRequest.HttpClientRequest) =>
  Effect.gen(function* () {
    const url = request.url
    fake.requests.push(`${request.method} ${url}`)
    const json = (body: unknown, status = 200) =>
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
      )
    if (url.startsWith(GoogleConnector.TOKEN_URL)) {
      if (fake.tokenGate) {
        yield* Deferred.succeed(fake.tokenGate.requested, undefined)
        yield* Deferred.await(fake.tokenGate.release)
      }
      return json(fake.tokenResponse.body, fake.tokenResponse.status)
    }
    if (url.startsWith(GoogleConnector.REVOKE_URL)) return json({})
    if (url.startsWith(GoogleConnector.USERINFO_URL)) {
      return fake.userinfoStatus === 200 ? json({ email: "you@example.com" }) : json({ error: "unauthorized" }, fake.userinfoStatus)
    }
    if (Object.values(GoogleConnector.BASES).some((base) => url.startsWith(base)))
      return HttpClientResponse.fromWeb(request, fake.apiResponse ?? new Response("{}", { status: 200 }))
    return json({ error: "unexpected url" }, 500)
  }),
)

const layer = AppNodeBuilder.build(
  LayerNode.group([Database.node, Bus.node, Global.node, KV.node, Vault.node, Connector.node]),
  [Bus.node.replace(Bus.configured({ persist: true })), httpClient.replace(Layer.succeed(HttpClient.HttpClient, fakeHttp))],
)

const it = testEffect(layer)

const seedConnected = Effect.fnUntraced(function* () {
  const connector = yield* Connector.Service
  const vault = yield* Vault.Service
  const kv = yield* KV.Service
  const id = yield* vault.put({ label: "google_client_id", provider: "google", value: "cid" })
  const secret = yield* vault.put({ label: "google_client_secret", provider: "google", value: "csecret" })
  const refresh = yield* vault.put({ label: "google_refresh_token", provider: "google", value: "refresh-1" })
  yield* kv.set(
    "connector.google.state",
    JSON.parse(
      JSON.stringify({
        state: "connected",
        account: "you@example.com",
        connectedAt: 1700000000000,
        vault: { clientID: id.id, clientSecret: secret.id, refresh: refresh.id },
      }),
    ) as KV.Value,
  )
  return connector
})

describe("Google connector helpers", () => {
  it.effect("parses Desktop client JSON and plain fields, rejects garbage", () =>
    Effect.sync(() => {
      resetFake()
      expect(GoogleConnector.parseClientCredentials({ clientJson: CLIENT_JSON })).toEqual({
        clientID: "test-client-id",
        clientSecret: "test-client-secret",
      })
      expect(GoogleConnector.parseClientCredentials({ clientID: "a", clientSecret: "b" })).toEqual({
        clientID: "a",
        clientSecret: "b",
      })
      expect(GoogleConnector.parseClientCredentials({ clientJson: "not json" })).toBeUndefined()
      expect(GoogleConnector.parseClientCredentials({ clientJson: "{}" })).toBeUndefined()
      expect(GoogleConnector.parseClientCredentials({})).toBeUndefined()
    }),
  )

  it.effect("builds a PKCE authorization URL with offline access and the connector scopes", () =>
    Effect.sync(() => {
      const url = new URL(
        GoogleConnector.buildAuthURL({
          clientID: "cid",
          redirectURI: "http://127.0.0.1:4444/callback",
          state: "state-1",
          challenge: "challenge-1",
        }),
      )
      expect(url.origin + url.pathname).toBe(GoogleConnector.AUTH_URL)
      expect(url.searchParams.get("client_id")).toBe("cid")
      expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:4444/callback")
      expect(url.searchParams.get("response_type")).toBe("code")
      expect(url.searchParams.get("code_challenge")).toBe("challenge-1")
      expect(url.searchParams.get("code_challenge_method")).toBe("S256")
      expect(url.searchParams.get("access_type")).toBe("offline")
      expect(url.searchParams.get("prompt")).toBe("consent")
      const scopes = (url.searchParams.get("scope") ?? "").split(" ")
      expect(scopes).toContain("https://www.googleapis.com/auth/gmail.modify")
      expect(scopes).toContain("https://www.googleapis.com/auth/gmail.send")
      expect(scopes).toContain("https://www.googleapis.com/auth/calendar")
      expect(scopes).toContain("https://www.googleapis.com/auth/drive")
    }),
  )

  it.effect("uses the reusable desktop OAuth protocol with provider-specific endpoints and parameters", () =>
    Effect.gen(function* () {
      const provider = {
        name: "Example",
        authorizationEndpoint: "https://login.example.test/authorize",
        tokenEndpoint: "https://login.example.test/token",
        revokeEndpoint: "https://login.example.test/revoke",
        scopes: ["mail.read", "calendar.read"],
        authorizationParameters: { prompt: "consent", audience: "desktop", state: "provider-state" },
        tokenParameters: { audience: "desktop", grant_type: "provider-value" },
      } satisfies OAuthDesktopConnector.Provider
      const url = new URL(
        OAuthDesktopConnector.authorizationURL(provider, {
          clientID: "client-id",
          redirectURI: "http://127.0.0.1:1234/callback",
          state: "state-value",
          challenge: "pkce-challenge",
        }),
      )
      expect(url.origin + url.pathname).toBe(provider.authorizationEndpoint)
      expect(url.searchParams.get("scope")).toBe("mail.read calendar.read")
      expect(url.searchParams.get("prompt")).toBe("consent")
      expect(url.searchParams.get("audience")).toBe("desktop")
      expect(url.searchParams.get("state")).toBe("state-value")
      expect(OAuthDesktopConnector.decodeTokenResponse('{"access_token":"access","refresh_token":"refresh"}')).toMatchObject({
        accessToken: "access",
        refreshToken: "refresh",
      })

      const requests: string[] = []
      const forms: string[] = []
      const http = HttpClient.make((request: HttpClientRequest.HttpClientRequest) =>
        Effect.gen(function* () {
          requests.push(`${request.method} ${request.url}`)
          const webRequest = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie)
          forms.push(yield* Effect.promise(() => webRequest.text()))
          return HttpClientResponse.fromWeb(request, Response.json({ access_token: "provider-access" }))
        }),
      )
      const result = yield* OAuthDesktopConnector.exchangeCode(http, provider, {
        code: "authorization-code",
        verifier: "verifier",
        credentials: { clientID: "client-id", clientSecret: "client-secret" },
        redirectURI: "http://127.0.0.1:1234/callback",
      })
      yield* OAuthDesktopConnector.revokeToken(http, provider, "provider-refresh")
      expect(requests).toEqual([
        "POST https://login.example.test/token",
        "POST https://login.example.test/revoke",
      ])
      expect(new URLSearchParams(forms[0]).get("audience")).toBe("desktop")
      expect(new URLSearchParams(forms[0]).get("grant_type")).toBe("authorization_code")
      expect(result.tokens.accessToken).toBe("provider-access")
    }),
  )

  it.live("runs the PKCE callback and pasted-redirect flow for a non-Google provider", () =>
    Effect.gen(function* () {
      const provider = {
        name: "Example",
        authorizationEndpoint: "https://login.example.test/authorize",
        tokenEndpoint: "https://login.example.test/token",
        callbackPath: "/oauth/callback",
        scopes: ["profile.read"],
      } satisfies OAuthDesktopConnector.Provider
      const flow = yield* OAuthDesktopConnector.begin(provider, { clientID: "example-client" })
      const redirect = new URL(flow.redirectURI)
      expect(redirect.pathname).toBe(provider.callbackPath)
      redirect.searchParams.set("state", "wrong-state")
      redirect.searchParams.set("code", "stale-code")
      const rejected = yield* flow.acceptRedirect(redirect.toString()).pipe(Effect.flip)
      expect(rejected.message).toContain("state did not match")

      redirect.searchParams.set("state", flow.state)
      redirect.searchParams.set("code", "example-code")
      yield* flow.acceptRedirect(redirect.toString())
      expect(yield* flow.code).toBe("example-code")
      yield* flow.answer()
    }),
  )

  it.effect("decodes token responses and id-token emails", () =>
    Effect.sync(() => {
      expect(GoogleConnector.decodeTokenText(JSON.stringify({ access_token: "a", refresh_token: "r", expires_in: 42 }))).toEqual({
        accessToken: "a",
        refreshToken: "r",
        expiresIn: 42,
        idToken: undefined,
        error: undefined,
      })
      expect(GoogleConnector.decodeTokenText(JSON.stringify({ error: "invalid_grant" })).error).toBe("invalid_grant")
      const idToken = `x.${Buffer.from(JSON.stringify({ email: "you@example.com" })).toString("base64url")}.y`
      expect(GoogleConnector.decodeIdTokenEmail(idToken)).toBe("you@example.com")
      expect(GoogleConnector.decodeIdTokenEmail("garbage")).toBeUndefined()
    }),
  )

  it.effect("reader bots get Google reads but never send/write tools", () =>
    Effect.sync(() => {
      for (const tool of ["gmail_search", "gmail_read", "calendar_list", "calendar_events", "drive_search", "drive_read"]) {
        expect(Bot.READER_TOOLS).toContain(tool)
      }
      for (const tool of ["gmail_send", "gmail_draft", "gmail_reply", "gmail_modify", "drive_delete", "calendar_create"]) {
        expect(Bot.READER_TOOLS).not.toContain(tool)
      }
    }),
  )
})

describe("Connector service", () => {
  it.effect("starts disconnected and cannot mint access tokens", () =>
    Effect.gen(function* () {
      resetFake()
      const connector = yield* Connector.Service
      const status = yield* connector.status("google")
      expect(status.state).toBe("disconnected")
      const failure = yield* connector.accessToken("google").pipe(Effect.flip)
      expect(failure).toBeInstanceOf(Connector.InvalidError)
      expect(failure.message).toContain("not connected")
    }),
  )

  it.effect("beginConnect stores credentials in the vault and cancel unwinds to disconnected", () =>
    Effect.gen(function* () {
      resetFake()
      const connector = yield* Connector.Service
      const vault = yield* Vault.Service
      const { authUrl } = yield* connector.beginConnect("google", { clientJson: CLIENT_JSON })
      const url = new URL(authUrl)
      expect(url.searchParams.get("client_id")).toBe("test-client-id")
      expect(url.searchParams.get("code_challenge")).toBeTruthy()
      expect(url.searchParams.get("state")).toBeTruthy()

      const entries = yield* vault.list()
      expect(entries.map((entry) => entry.label).sort()).toEqual(["google_client_id", "google_client_secret"])
      for (const entry of entries) {
        expect(JSON.stringify(entry)).not.toContain("test-client-secret")
      }
      const secret = entries.find((entry) => entry.label === "google_client_secret")
      expect(secret && (yield* vault.resolve(secret.id))).toBe("test-client-secret")

      expect((yield* connector.status("google")).state).toBe("connecting")
      yield* connector.cancelConnect("google")
      expect((yield* connector.status("google")).state).toBe("disconnected")
    }),
  )

  it.effect("refreshes once, caches the access token in memory, and health-checks", () =>
    Effect.gen(function* () {
      resetFake()
      const connector = yield* seedConnected()
      const first = yield* connector.accessToken("google")
      expect(first).toBe("access-token-1")
      const second = yield* connector.accessToken("google")
      expect(second).toBe("access-token-1")
      expect(fake.requests.filter((line) => line.startsWith(`POST ${GoogleConnector.TOKEN_URL}`))).toHaveLength(1)

      const health = yield* connector.health("google")
      expect(health).toMatchObject({ ok: true, account: "you@example.com" })
    }),
  )

  it.effect("a revoked refresh token flips status to error", () =>
    Effect.gen(function* () {
      resetFake()
      fake.tokenResponse = { status: 400, body: { error: "invalid_grant", error_description: "Token has been revoked." } }
      const connector = yield* seedConnected()
      const failure = yield* connector.accessToken("google").pipe(Effect.flip)
      expect(failure.message).toContain("revoked")
      const status = yield* connector.status("google")
      expect(status.state).toBe("error")
      expect(status.error).toContain("revoked")
    }),
  )

  it.effect("disconnect revokes and wipes every vault secret", () =>
    Effect.gen(function* () {
      resetFake()
      const connector = yield* seedConnected()
      const vault = yield* Vault.Service
      yield* connector.disconnect("google")
      expect(fake.requests.some((line) => line.startsWith(`POST ${GoogleConnector.REVOKE_URL}`))).toBe(true)
      const remaining = (yield* vault.list()).filter((entry) => entry.provider === "google")
      expect(remaining).toEqual([])
      expect((yield* connector.status("google")).state).toBe("disconnected")
      const failure = yield* connector.accessToken("google").pipe(Effect.flip)
      expect(failure.message).toContain("not connected")
    }),
  )

  it.effect("disconnect prevents an in-flight refresh from repopulating the access-token cache", () =>
    Effect.gen(function* () {
      resetFake()
      const requested = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      fake.tokenGate = { requested, release }
      const connector = yield* seedConnected()
      const fiber = yield* connector.accessToken("google").pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(requested)

      yield* connector.disconnect("google")
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.join(fiber).pipe(Effect.exit)

      expect(result._tag).toBe("Failure")
      expect((yield* connector.status("google")).state).toBe("disconnected")
      const missing = yield* connector.accessToken("google").pipe(Effect.flip)
      expect(missing.message).toContain("not connected")
    }),
  )

  it.effect("stops reading oversized Google JSON and downloads at their limits", () =>
    Effect.gen(function* () {
      resetFake()
      const connector = yield* seedConnected()
      const total = 2 * 1024 * 1024
      let apiBytes = 0
      fake.apiResponse = new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (apiBytes >= total) {
              controller.close()
              return
            }
            const chunk = new Uint8Array(64 * 1024)
            apiBytes += chunk.byteLength
            controller.enqueue(chunk)
          },
        }),
      )

      const apiFailure = yield* connector.call("google", "gmail", "GET", "/users/me/profile").pipe(Effect.flip)
      expect(apiFailure.message).toContain("exceeded")
      expect(apiBytes).toBeLessThan(total)

      let downloadBytes = 0
      fake.apiResponse = new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (downloadBytes >= 128 * 1024) {
              controller.close()
              return
            }
            const chunk = new Uint8Array(16 * 1024)
            downloadBytes += chunk.byteLength
            controller.enqueue(chunk)
          },
        }),
      )
      const downloadFailure = yield* connector.download("google", "drive", "/files/file-1?alt=media").pipe(Effect.flip)
      expect(downloadFailure.message).toContain("exceeded")
      expect(downloadBytes).toBeLessThan(128 * 1024)
    }),
  )

  it.live("completes the loopback PKCE callback and stores the refresh token in the vault", () =>
    Effect.gen(function* () {
      resetFake()
      fake.tokenResponse = {
        status: 200,
        body: { access_token: "access-token-1", refresh_token: "refresh-xyz", expires_in: 3600 },
      }
      const connector = yield* Connector.Service
      const vault = yield* Vault.Service
      const { authUrl } = yield* connector.beginConnect("google", { clientJson: CLIENT_JSON })
      const url = new URL(authUrl)
      const redirect = new URL(url.searchParams.get("redirect_uri") ?? "")
      const state = url.searchParams.get("state") ?? ""

      const response = yield* Effect.promise(() =>
        fetch(`${redirect.origin}${redirect.pathname}?state=${encodeURIComponent(state)}&code=test-code`),
      )
      expect(response.status).toBe(200)

      const deadline = Date.now() + 10_000
      let status = yield* connector.status("google")
      while (status.state !== "connected" && Date.now() < deadline) {
        yield* Effect.sleep("25 millis")
        status = yield* connector.status("google")
      }
      expect(status.state).toBe("connected")
      expect(status.account).toBe("you@example.com")

      const refresh = (yield* vault.list()).find((entry) => entry.label === "google_refresh_token")
      expect(refresh).toBeTruthy()
      expect(refresh && (yield* vault.resolve(refresh.id))).toBe("refresh-xyz")
      expect(JSON.stringify(status)).not.toContain("refresh-xyz")
      expect(JSON.stringify(status)).not.toContain("access-token-1")
    }),
  )

  it.live("accepts a pasted OAuth redirect and fences a cancelled sign-in", () =>
    Effect.gen(function* () {
      resetFake()
      fake.tokenResponse = {
        status: 200,
        body: { access_token: "manual-access-token", refresh_token: "manual-refresh-token", expires_in: 3600 },
      }
      const connector = yield* Connector.Service
      const first = yield* connector.beginConnect("google", { clientJson: CLIENT_JSON })
      const duplicate = yield* connector.beginConnect("google", { clientJson: CLIENT_JSON }).pipe(Effect.flip)
      expect(duplicate.message).toContain("already in progress")
      yield* connector.cancelConnect("google")

      const second = yield* connector.beginConnect("google", { clientJson: CLIENT_JSON })
      const secondURL = new URL(second.authUrl)
      const redirect = new URL(secondURL.searchParams.get("redirect_uri") ?? "")
      redirect.searchParams.set("state", new URL(first.authUrl).searchParams.get("state") ?? "")
      redirect.searchParams.set("code", "stale-code")
      const stale = yield* connector.beginConnect("google", { redirectURL: redirect.toString() }).pipe(Effect.flip)
      expect(stale.message).toContain("state did not match")
      expect((yield* connector.status("google")).state).toBe("connecting")

      redirect.searchParams.set("state", secondURL.searchParams.get("state") ?? "")
      redirect.searchParams.set("code", "manual-code")

      const connected = yield* Deferred.make<void>()
      const bus = yield* Bus.Service
      const unsubscribe = yield* bus.listen((event) => {
        if (event.type !== "connector.updated") return Effect.void
        return connector.status("google").pipe(
          Effect.flatMap((status) => (status.state === "connected" ? Deferred.succeed(connected, undefined) : Effect.void)),
          Effect.asVoid,
        )
      })
      yield* Effect.addFinalizer(() => unsubscribe)

      const submitted = yield* connector.beginConnect("google", { redirectURL: redirect.toString() })
      expect(submitted.authUrl).toBe(second.authUrl)
      yield* Deferred.await(connected).pipe(Effect.timeout("10 seconds"))
      expect((yield* connector.status("google")).state).toBe("connected")
    }),
  )
})
