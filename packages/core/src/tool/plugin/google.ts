export * as GoogleTools from "./google.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Tool } from "@opencode/schema/tool"
import { Connector } from "../../connector.js"
import { GoogleConnector } from "../../connector/google.js"
import { Permission } from "../../permission.js"
import { redactString } from "@opencode/util/redact"

/** Read tools a reader-preset bot may use (mirrored in bot.ts READER_TOOLS). */
export const READ_TOOLS = ["gmail_search", "gmail_read", "calendar_list", "calendar_events", "drive_search", "drive_read"] as const
/** Write/send tools: always ask first; reader bots never see them. */
export const WRITE_TOOLS = GoogleConnector.WRITE_TOOLS

const PROVIDER = Connector.ProviderID.make("google")
const MAX_TEXT = 8000

const Output = Schema.Struct({ message: Schema.String, data: Schema.Json })

const redact = (value: Schema.Json): Schema.Json => {
  if (typeof value === "string") return redactString(value)
  if (Array.isArray(value)) return value.map(redact)
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [redactString(key), redact(item)]))
  return value
}

const data = (value: Schema.Json | undefined): Record<string, Schema.Json> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, Schema.Json>) : {}
const list = (value: Schema.Json) => (Array.isArray(value) ? value : [])
const text = (value: Schema.Json | undefined) => (typeof value === "string" ? value : undefined)
const cap = (value: string) => (value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}\n…(truncated)` : value)

function headers(message: Schema.Json): Record<string, string> {
  const payload = data(data(message).payload)
  const found: Record<string, string> = {}
  for (const header of list(payload.headers)) {
    const row = data(header)
    const name = text(row.name)
    const value = text(row.value)
    if (name && value !== undefined) found[name.toLowerCase()] = value
  }
  return found
}

function bodyText(message: Schema.Json): string | undefined {
  const walk = (part: Schema.Json): string | undefined => {
    const node = data(part)
    const mime = text(node.mimeType)
    const encoded = text(data(node.body).data)
    if (encoded && (mime === "text/plain" || mime === undefined)) {
      try {
        return Buffer.from(encoded, "base64url").toString("utf8")
      } catch {
        return undefined
      }
    }
    for (const child of list(node.parts)) {
      const found = walk(child)
      if (found) return found
    }
    return undefined
  }
  return walk(data(message).payload as Schema.Json) ?? text(data(message).snippet)
}

function mimeRaw(input: { to: string; subject: string; body: string; replyTo?: string; references?: string[] }): string {
  const lines = [`To: ${input.to}`, `Subject: ${input.subject}`]
  if (input.replyTo) lines.push(`In-Reply-To: ${input.replyTo}`)
  if (input.references?.length) lines.push(`References: ${input.references.join(" ")}`)
  lines.push("", input.body)
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url")
}

const summarizeMessage = (message: Schema.Json) => {
  const head = headers(message)
  const row = data(message)
  return {
    id: text(row.id),
    threadId: text(row.threadId),
    from: head.from,
    to: head.to,
    subject: head.subject,
    date: head.date,
    snippet: text(row.snippet),
  }
}

export const Plugin = {
  id: "opencode.tool.google",
  effect: Effect.fn("GoogleTools.Plugin")(function* (ctx: Context) {
    const connector = yield* Connector.Service
    const permission = yield* Permission.Service

    const failure = (error: unknown) =>
      new ToolFailure({ message: redactString(error instanceof Error ? error.message : String(error)) })

    const call = (base: "gmail" | "calendar" | "drive", method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: Schema.Json) =>
      connector.call(PROVIDER, base, method, path, body).pipe(Effect.mapError(failure))

    const download = (base: "drive", path: string) =>
      connector.download(PROVIDER, base, path).pipe(Effect.mapError(failure))

    type Ctx = Tool.Context
    const json = (value: unknown): Schema.Json => JSON.parse(JSON.stringify(value)) as Schema.Json

    yield* ctx.tool.transform((editor) => {
      const add = (
        name: string,
        description: string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        input: Tool.ValueSchema<any>,
        write: boolean,
        execute: (input: never, context: Ctx) => Effect.Effect<{ message: string; data: Schema.Json; content: string }, ToolFailure>,
      ) => {
        void write
        return editor.add({
          name,
          description,
          input,
          output: Output,
          options: { codemode: false },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          execute: (raw: any, context: Ctx) =>
            Effect.gen(function* () {
              const result = yield* execute(raw as never, context)
              return {
                output: { message: redactString(result.message), data: redact(result.data) },
                content: redactString(result.content),
              }
            }).pipe(Effect.mapError((error) => (error instanceof ToolFailure ? error : failure(error)))),
        })
      }

      const guard = (name: string, resource: string, write: boolean, context: Ctx) =>
        Effect.gen(function* () {
          const request = {
            action: name,
            resources: [resource],
            save: ["*"],
            metadata: { resource },
            ...Permission.invocation(context as Parameters<typeof Permission.invocation>[0]),
          }
          if (write) yield* permission.assert(request)
          else yield* permission.assertNotDenied(request)
        }).pipe(Effect.mapError((error) => (error instanceof ToolFailure ? error : failure(error))))

      // ---- Gmail reads ----
      add(
        "gmail_search",
        "Search Gmail. Returns matching messages with from/subject/date/snippet (bounded). Connect Google in Settings first.",
        Schema.Struct({
          query: Schema.String.annotate({ description: "Gmail search syntax, e.g. 'from:boss newer_than:7d'." }),
          maxResults: Schema.Number.pipe(Schema.optional).annotate({ description: "Max messages, 1-25 (default 10)." }),
        }),
        false,
        (input: { query: string; maxResults?: number }, context) =>
          Effect.gen(function* () {
            yield* guard("gmail_search", input.query, false, context)
            const limit = Math.min(25, Math.max(1, Math.floor(input.maxResults ?? 10)))
            const found = yield* call("gmail", "GET", `/users/me/messages?maxResults=${limit}&q=${encodeURIComponent(input.query)}`)
            const ids = list(data(found).messages).map((entry) => text(data(entry).id)).filter((id): id is string => id !== undefined)
            const messages = yield* Effect.forEach(ids, (id) =>
              call("gmail", "GET", `/users/me/messages/${encodeURIComponent(id)}?format=metadata`).pipe(
                Effect.catch(() => Effect.succeed(null as Schema.Json | null)),
              ),
            )
            const summaries = messages.filter((m): m is Schema.Json => m !== null).map(summarizeMessage)
            return {
              message: `${summaries.length} message(s)`,
              data: json(summaries),
              content: summaries.length
                ? summaries.map((s) => `- [${s.id}] ${s.date ?? ""} ${s.from ?? ""} — ${s.subject ?? "(no subject)"}\n  ${s.snippet ?? ""}`).join("\n")
                : "No messages matched.",
            }
          }),
      )

      add(
        "gmail_read",
        "Read one Gmail message by id: headers, snippet, and plain-text body (bounded).",
        Schema.Struct({ id: Schema.String }),
        false,
        (input: { id: string }, context) =>
          Effect.gen(function* () {
            yield* guard("gmail_read", input.id, false, context)
            const message = yield* call("gmail", "GET", `/users/me/messages/${encodeURIComponent(input.id)}?format=full`)
            const head = headers(message)
            const body = cap(bodyText(message) ?? "")
            const summary = summarizeMessage(message)
            return {
              message: `Message ${input.id}`,
              data: json({ ...summary, body }),
              content: [`From: ${head.from ?? ""}`, `To: ${head.to ?? ""}`, `Subject: ${head.subject ?? ""}`, `Date: ${head.date ?? ""}`, "", body].join("\n"),
            }
          }),
      )

      // ---- Calendar reads ----
      add(
        "calendar_list",
        "List calendars on the connected Google account.",
        Schema.Struct({}),
        false,
        (_input: Record<string, never>, context) =>
          Effect.gen(function* () {
            yield* guard("calendar_list", "calendars", false, context)
            const result = yield* call("calendar", "GET", "/users/me/calendarList?maxResults=50")
            const items = list(data(result).items).map((entry) => {
              const row = data(entry)
              return { id: text(row.id), summary: text(row.summary), timeZone: text(row.timeZone), accessRole: text(row.accessRole), primary: row.primary === true }
            })
            return {
              message: `${items.length} calendar(s)`,
              data: json(items),
              content: items.length ? items.map((c) => `- ${c.summary ?? c.id} (${c.timeZone ?? ""})${c.primary ? " [primary]" : ""}`).join("\n") : "No calendars.",
            }
          }),
      )

      add(
        "calendar_events",
        "List events on a calendar between timeMin and timeMax (ISO timestamps). Defaults: primary calendar, next 7 days.",
        Schema.Struct({
          calendarId: Schema.String.pipe(Schema.optional).annotate({ description: "Calendar id (default 'primary')." }),
          timeMin: Schema.String.pipe(Schema.optional),
          timeMax: Schema.String.pipe(Schema.optional),
          query: Schema.String.pipe(Schema.optional).annotate({ description: "Free-text filter." }),
          maxResults: Schema.Number.pipe(Schema.optional),
        }),
        false,
        (input: { calendarId?: string; timeMin?: string; timeMax?: string; query?: string; maxResults?: number }, context) =>
          Effect.gen(function* () {
            const calendarID = input.calendarId ?? "primary"
            yield* guard("calendar_events", calendarID, false, context)
            const min = input.timeMin ?? new Date().toISOString()
            const max = input.timeMax ?? new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
            const limit = Math.min(50, Math.max(1, Math.floor(input.maxResults ?? 20)))
            const path = `/calendars/${encodeURIComponent(calendarID)}/events?singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(min)}&timeMax=${encodeURIComponent(max)}&maxResults=${limit}${input.query ? `&q=${encodeURIComponent(input.query)}` : ""}`
            const result = yield* call("calendar", "GET", path)
            const items = list(data(result).items).map((entry) => {
              const row = data(entry)
              return {
                id: text(row.id),
                summary: text(row.summary),
                start: data(row.start).dateTime ?? data(row.start).date,
                end: data(row.end).dateTime ?? data(row.end).date,
                location: text(row.location),
                description: text(row.description),
                organizer: text(data(row.organizer).email),
              }
            })
            return {
              message: `${items.length} event(s)`,
              data: json(items),
              content: items.length
                ? items.map((e) => `- [${e.id}] ${e.start ?? ""} — ${e.summary ?? "(no title)"}${e.location ? ` @ ${e.location}` : ""}`).join("\n")
                : "No events in that range.",
            }
          }),
      )

      // ---- Drive reads ----
      add(
        "drive_search",
        "Search Drive files by name/content query. Returns id, name, type, modified time, size.",
        Schema.Struct({
          query: Schema.String.annotate({ description: "Drive query text, e.g. 'name contains \"report\"'." }),
          maxResults: Schema.Number.pipe(Schema.optional),
        }),
        false,
        (input: { query: string; maxResults?: number }, context) =>
          Effect.gen(function* () {
            yield* guard("drive_search", input.query, false, context)
            const limit = Math.min(50, Math.max(1, Math.floor(input.maxResults ?? 20)))
            const path = `/files?pageSize=${limit}&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)&q=${encodeURIComponent(input.query)}`
            const result = yield* call("drive", "GET", path)
            const items = list(data(result).files).map((entry) => {
              const row = data(entry)
              return { id: text(row.id), name: text(row.name), mimeType: text(row.mimeType), modifiedTime: text(row.modifiedTime), size: text(row.size) }
            })
            return {
              message: `${items.length} file(s)`,
              data: json(items),
              content: items.length ? items.map((f) => `- [${f.id}] ${f.name ?? ""} (${f.mimeType ?? ""}, ${f.modifiedTime ?? ""})`).join("\n") : "No files matched.",
            }
          }),
      )

      add(
        "drive_read",
        "Read a Drive file's text content (Google Docs export as text; plain-text files read directly). Bounded output.",
        Schema.Struct({ id: Schema.String }),
        false,
        (input: { id: string }, context) =>
          Effect.gen(function* () {
            yield* guard("drive_read", input.id, false, context)
            const meta = yield* call(
              "drive",
              "GET",
              `/files/${encodeURIComponent(input.id)}?fields=id,name,mimeType,size,modifiedTime`,
            )
            const row = data(meta)
            const mime = text(row.mimeType) ?? ""
            const googleDoc = mime.startsWith("application/vnd.google-apps.")
            const bytes = googleDoc
              ? yield* download("drive", `/files/${encodeURIComponent(input.id)}/export?mimeType=text%2Fplain`)
              : yield* download("drive", `/files/${encodeURIComponent(input.id)}?alt=media`)
            const content = cap(new TextDecoder().decode(bytes.slice(0, 64 * 1024)))
            return {
              message: text(row.name) ?? input.id,
              data: json({ id: input.id, name: text(row.name), mimeType: mime, content }),
              content: `${text(row.name) ?? input.id} (${mime})\n\n${content}`,
            }
          }),
      )

      // ---- Gmail writes (ask first) ----
      const mailInput = Schema.Struct({
        to: Schema.String,
        subject: Schema.String,
        body: Schema.String,
      })

      add(
        "gmail_draft",
        "Create a Gmail draft (does not send). Asks the user first.",
        mailInput,
        true,
        (input: { to: string; subject: string; body: string }, context) =>
          Effect.gen(function* () {
            yield* guard("gmail_draft", input.to, true, context)
            const result = yield* call("gmail", "POST", "/users/me/drafts", {
              message: { raw: mimeRaw(input) },
            } as Schema.Json)
            return { message: "Draft created", data: result, content: `Draft created: ${JSON.stringify(result)}` }
          }),
      )

      add(
        "gmail_send",
        "Send an email via Gmail. Asks the user first.",
        mailInput,
        true,
        (input: { to: string; subject: string; body: string }, context) =>
          Effect.gen(function* () {
            yield* guard("gmail_send", input.to, true, context)
            const result = yield* call("gmail", "POST", "/users/me/messages/send", { raw: mimeRaw(input) } as Schema.Json)
            return { message: "Message sent", data: result, content: `Sent: ${JSON.stringify(result)}` }
          }),
      )

      add(
        "gmail_reply",
        "Reply to an existing Gmail message by id. Asks the user first.",
        Schema.Struct({ id: Schema.String, body: Schema.String }),
        true,
        (input: { id: string; body: string }, context) =>
          Effect.gen(function* () {
            yield* guard("gmail_reply", input.id, true, context)
            const original = yield* call("gmail", "GET", `/users/me/messages/${encodeURIComponent(input.id)}?format=metadata`)
            const head = headers(original)
            const subject = head.subject?.startsWith("Re:") ? head.subject : `Re: ${head.subject ?? "(no subject)"}`
            const references = [head["message-id"], head.references].filter((v): v is string => v !== undefined)
            const result = yield* call("gmail", "POST", "/users/me/messages/send", {
              raw: mimeRaw({ to: head.from ?? "", subject, body: input.body, replyTo: head["message-id"], references }),
              threadId: text(data(original).threadId),
            } as Schema.Json)
            return { message: "Reply sent", data: result, content: `Reply sent: ${JSON.stringify(result)}` }
          }),
      )

      add(
        "gmail_modify",
        "Add/remove Gmail labels on a message (e.g. add STARRED, remove INBOX to archive). Asks the user first.",
        Schema.Struct({
          id: Schema.String,
          addLabels: Schema.Array(Schema.String).pipe(Schema.optional),
          removeLabels: Schema.Array(Schema.String).pipe(Schema.optional),
        }),
        true,
        (input: { id: string; addLabels?: readonly string[]; removeLabels?: readonly string[] }, context) =>
          Effect.gen(function* () {
            yield* guard("gmail_modify", input.id, true, context)
            const result = yield* call("gmail", "POST", `/users/me/messages/${encodeURIComponent(input.id)}/modify`, {
              addLabelIds: [...(input.addLabels ?? [])],
              removeLabelIds: [...(input.removeLabels ?? [])],
            } as Schema.Json)
            return { message: "Message modified", data: result, content: JSON.stringify(result) }
          }),
      )

      // ---- Calendar writes ----
      add(
        "calendar_create",
        "Create a calendar event. Asks the user first.",
        Schema.Struct({
          calendarId: Schema.String.pipe(Schema.optional),
          summary: Schema.String,
          start: Schema.String.annotate({ description: "ISO date-time, or YYYY-MM-DD for all-day." }),
          end: Schema.String,
          description: Schema.String.pipe(Schema.optional),
          location: Schema.String.pipe(Schema.optional),
          attendees: Schema.Array(Schema.String).pipe(Schema.optional).annotate({ description: "Attendee email addresses." }),
        }),
        true,
        (
          input: { calendarId?: string; summary: string; start: string; end: string; description?: string; location?: string; attendees?: readonly string[] },
          context,
        ) =>
          Effect.gen(function* () {
            const calendarID = input.calendarId ?? "primary"
            yield* guard("calendar_create", input.summary, true, context)
            const when = (value: string) => (value.includes("T") ? { dateTime: value } : { date: value })
            const result = yield* call(
              "calendar",
              "POST",
              `/calendars/${encodeURIComponent(calendarID)}/events`,
              json({
                summary: input.summary,
                description: input.description,
                location: input.location,
                start: when(input.start),
                end: when(input.end),
                attendees: (input.attendees ?? []).map((email) => ({ email })),
              }),
            )
            return { message: "Event created", data: result, content: `Event created: ${JSON.stringify(result)}` }
          }),
      )

      add(
        "calendar_delete",
        "Delete a calendar event by id. Asks the user first.",
        Schema.Struct({ calendarId: Schema.String.pipe(Schema.optional), eventId: Schema.String }),
        true,
        (input: { calendarId?: string; eventId: string }, context) =>
          Effect.gen(function* () {
            const calendarID = input.calendarId ?? "primary"
            yield* guard("calendar_delete", input.eventId, true, context)
            yield* call("calendar", "DELETE", `/calendars/${encodeURIComponent(calendarID)}/events/${encodeURIComponent(input.eventId)}`)
            return { message: "Event deleted", data: { eventId: input.eventId } as Schema.Json, content: `Deleted event ${input.eventId}.` }
          }),
      )

      // ---- Drive writes ----
      add(
        "drive_upload",
        "Upload a text file to Drive (optionally into a folder by id). Asks the user first.",
        Schema.Struct({
          name: Schema.String,
          content: Schema.String.annotate({ description: "File text content." }),
          mimeType: Schema.String.pipe(Schema.optional).annotate({ description: "Default text/plain." }),
          folderId: Schema.String.pipe(Schema.optional).annotate({ description: "Parent folder id." }),
        }),
        true,
        (input: { name: string; content: string; mimeType?: string; folderId?: string }, context) =>
          Effect.gen(function* () {
            yield* guard("drive_upload", input.name, true, context)
            const mime = input.mimeType ?? "text/plain"
            const result = yield* connector
              .upload(
                PROVIDER,
                "driveUpload",
                "/files?uploadType=multipart",
                json({ name: input.name, parents: input.folderId ? [input.folderId] : undefined }),
                input.content,
                mime,
              )
              .pipe(Effect.mapError(failure))
            return { message: "Uploaded", data: result, content: `Uploaded: ${JSON.stringify(result)}` }
          }),
      )

      add(
        "drive_download",
        "Download a Drive file's bytes as text (bounded). Asks the user first.",
        Schema.Struct({ id: Schema.String }),
        true,
        (input: { id: string }, context) =>
          Effect.gen(function* () {
            yield* guard("drive_download", input.id, true, context)
            const bytes = yield* download("drive", `/files/${encodeURIComponent(input.id)}?alt=media`)
            const content = cap(new TextDecoder().decode(bytes.slice(0, 64 * 1024)))
            return {
              message: `Downloaded ${input.id} (${bytes.length} bytes)`,
              data: { id: input.id, size: bytes.length, content } as Schema.Json,
              content,
            }
          }),
      )

      add(
        "drive_create_folder",
        "Create a Drive folder (optionally inside a parent folder id). Asks the user first.",
        Schema.Struct({ name: Schema.String, parentId: Schema.String.pipe(Schema.optional) }),
        true,
        (input: { name: string; parentId?: string }, context) =>
          Effect.gen(function* () {
            yield* guard("drive_create_folder", input.name, true, context)
            const result = yield* call(
              "drive",
              "POST",
              "/files",
              json({
                name: input.name,
                mimeType: "application/vnd.google-apps.folder",
                parents: input.parentId ? [input.parentId] : undefined,
              }),
            )
            return { message: "Folder created", data: result, content: `Folder created: ${JSON.stringify(result)}` }
          }),
      )

      add(
        "drive_share",
        "Share a Drive file: give a user (email + role reader/writer) or anyone a link role. Asks the user first.",
        Schema.Struct({
          id: Schema.String,
          email: Schema.String.pipe(Schema.optional),
          role: Schema.Literals(["reader", "writer", "commenter"]).annotate({ description: "Permission role (default reader)." }),
          anyone: Schema.Boolean.pipe(Schema.optional),
        }),
        true,
        (input: { id: string; email?: string; role?: "reader" | "writer" | "commenter"; anyone?: boolean }, context) =>
          Effect.gen(function* () {
            yield* guard("drive_share", input.id, true, context)
            const permission = input.anyone
              ? { role: input.role ?? "reader", type: "anyone" }
              : { role: input.role ?? "reader", type: "user", emailAddress: input.email }
            const result = yield* call("drive", "POST", `/files/${encodeURIComponent(input.id)}/permissions`, json(permission))
            return { message: "Shared", data: result, content: `Shared: ${JSON.stringify(result)}` }
          }),
      )

      add(
        "drive_delete",
        "Delete a Drive file by id (moves to trash unless trash is disabled). Asks the user first.",
        Schema.Struct({ id: Schema.String }),
        true,
        (input: { id: string }, context) =>
          Effect.gen(function* () {
            yield* guard("drive_delete", input.id, true, context)
            yield* call("drive", "DELETE", `/files/${encodeURIComponent(input.id)}`)
            return { message: "Moved to trash", data: { id: input.id } as Schema.Json, content: `Deleted ${input.id}.` }
          }),
      )
    })
  }),
}
