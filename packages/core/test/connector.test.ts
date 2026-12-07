import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Bot } from "@opencode/core/bot"
import { Bus } from "@opencode/core/bus"
import { Connector } from "@opencode/core/connector"
import { GoogleConnector } from "@opencode/core/connector/google"
import { Database } from "@opencode/core/database/database"
import { KV } from "@opencode/core/kv"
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
}

const fakeHttp = HttpClient.make((request: HttpClientRequest.HttpClientRequest) =>
  Effect.sync(() => {
    const url = request.url
    fake.requests.push(`${request.method} ${url}`)
    const json = (body: unknown, status = 200) =>
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
      )
    if (url.startsWith(GoogleConnector.TOKEN_URL)) return json(fake.tokenResponse.body, fake.tokenResponse.status)
    if (url.startsWith(GoogleConnector.REVOKE_URL)) return json({})
    if (url.startsWith(GoogleConnector.USERINFO_URL)) {
      return fake.userinfoStatus === 200 ? json({ email: "you@example.com" }) : json({ error: "unauthorized" }, fake.userinfoStatus)
    }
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
})
