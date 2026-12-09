import { describe, expect } from "bun:test"
import { Effect, Schema, Stream } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Connector } from "@opencode/core/connector"
import { Permission } from "@opencode/core/permission"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { GoogleTools } from "@opencode/core/tool/plugin/google"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"
import { registerSecret } from "@opencode/util/redact"

const sessionID = Session.ID.make("ses_google_tool_test")
const json = (value: unknown): Schema.Json => JSON.parse(JSON.stringify(value)) as Schema.Json
let googleMessage: Schema.Json = json({})

const fakeConnector: Connector.Interface = Connector.Service.of({
  status: () => Effect.die("unused"),
  beginConnect: () => Effect.die("unused"),
  cancelConnect: () => Effect.void,
  disconnect: () => Effect.void,
  health: () => Effect.die("unused"),
  accessToken: () => Effect.die("unused"),
  call: (_provider, base, method, path) =>
    Effect.sync(() => {
      if (base === "drive" && method === "GET" && path.startsWith("/files?")) {
        // A folder match: Drive omits `size` for folders.
        return json({
          files: [
            {
              id: "folder-d-pharm",
              name: "D Pharm",
              mimeType: "application/vnd.google-apps.folder",
              modifiedTime: "2026-01-01T00:00:00.000Z",
            },
            {
              id: "file-1",
              name: "20112_Predicted-Paper-and-Notes.pdf",
              mimeType: "application/pdf",
              modifiedTime: "2026-01-02T00:00:00.000Z",
              size: "12345",
            },
          ],
        })
      }
      if (base === "calendar" && method === "GET" && path.startsWith("/users/me/calendarList")) {
        // No timeZone/accessRole on this calendar.
        return json({ items: [{ id: "cal-1", summary: "Primary" }] })
      }
      if (base === "gmail" && path.includes("/messages/secret-message?format=full")) return googleMessage
      return json({})
    }),
  download: () => Effect.die("unused"),
  upload: () => Effect.die("unused"),
})

const it = testEffect(AppNodeBuilder.build(Tool.node, toolNodeReplacements()))

const setup = Effect.gen(function* () {
  const assertions: Permission.AssertInput[] = []
  yield* registerToolPlugin(GoogleTools.Plugin, { event: { subscribe: () => Stream.never } }).pipe(
    Effect.provide(
      permissionLayer({
        assert: (input) => Effect.sync(() => assertions.push(input)),
        assertNotDenied: () => Effect.void,
      }),
    ),
    Effect.provideService(Connector.Service, fakeConnector),
  )
  return { registry: yield* Tool.Service, assertions }
})

describe("GoogleTools", () => {
  it.effect("drive_search returns folder matches that have no size field", () =>
    Effect.gen(function* () {
      const { registry } = yield* setup
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: "call-drive-search", name: "drive_search", input: { query: "name contains 'd pharm'" } },
      })

      expect(result.status).toBe("completed")
      expect(result.output).toEqual({
        message: "2 file(s)",
        data: [
          {
            id: "folder-d-pharm",
            name: "D Pharm",
            mimeType: "application/vnd.google-apps.folder",
            modifiedTime: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "file-1",
            name: "20112_Predicted-Paper-and-Notes.pdf",
            mimeType: "application/pdf",
            modifiedTime: "2026-01-02T00:00:00.000Z",
            size: "12345",
          },
        ],
      })
    }),
  )

  it.effect("calendar_list returns calendars with missing optional fields", () =>
    Effect.gen(function* () {
      const { registry } = yield* setup
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: "call-calendar-list", name: "calendar_list", input: {} },
      })

      expect(result.status).toBe("completed")
      expect(result.output).toEqual({
        message: "1 calendar(s)",
        data: [{ id: "cal-1", summary: "Primary", primary: false }],
      })
    }),
  )

  it.effect("sends Google writes through permission.assert", () =>
    Effect.gen(function* () {
      const { registry, assertions } = yield* setup
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call-gmail-send",
          name: "gmail_send",
          input: { to: "person@example.com", subject: "Hello", body: "Hi" },
        },
      })

      expect(result.status).toBe("completed")
      expect(assertions.map((item) => item.action)).toEqual(["gmail_send"])
    }),
  )

  it.effect("redacts registered vault secrets from Google tool data and model content", () =>
    Effect.gen(function* () {
      const secret = "google-tool-output-secret-2026"
      registerSecret(secret)
      googleMessage = json({
        id: "secret-message",
        threadId: "thread-1",
        snippet: `Preview ${secret}`,
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: `sender-${secret}@example.com` },
            { name: "Subject", value: secret },
          ],
          body: { data: Buffer.from(`Body ${secret}`).toString("base64url") },
        },
      })
      const { registry } = yield* setup
      const result = yield* executeTool(registry, {
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: "call-gmail-read-secret", name: "gmail_read", input: { id: "secret-message" } },
      })
      googleMessage = json({})

      expect(result.status).toBe("completed")
      expect(JSON.stringify(result.output)).not.toContain(secret)
      expect(JSON.stringify(result.content)).not.toContain(secret)
      expect(JSON.stringify(result.output)).toContain("[REDACTED]")
    }),
  )
})
