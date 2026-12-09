import { Automation } from "@opencode/schema/automation"
import { Bot } from "@opencode/schema/bot"
import { Session } from "@opencode/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema, OpenApi } from "effect/http-api"
import { AutomationNotFoundError, ForbiddenError, InvalidRequestError, SessionNotFoundError } from "../errors.js"

const EXPERIMENTAL =
  "Experimental: may change without compatibility guarantees. Set automations to false in the directory's config to disable access."
const errors = [AutomationNotFoundError, ForbiddenError] as const
const params = { automationID: Automation.ID }
const annotations = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({
    identifier: `experimental.automation.${identifier}`,
    summary,
    description: `${description} ${EXPERIMENTAL}`,
    // The routes share the `server.experimental` group with the persistent PTY prototype; tag them on their own.
    transform: (operation) => ({ ...operation, tags: ["experimental"] }),
  })

export const CreatePayload = Automation.CreateInput.annotate({ identifier: "Automation.CreatePayload" })
export type CreatePayload = typeof CreatePayload.Type

export const UpdatePayload = Automation.UpdateInput.annotate({ identifier: "Automation.UpdatePayload" })
export type UpdatePayload = typeof UpdatePayload.Type

export const ListQuery = Schema.Struct({
  sessionID: Session.ID.pipe(Schema.optional).annotate({ description: "Only automations created by this Session." }),
  botID: Bot.ID.pipe(Schema.optional).annotate({ description: "Only routines owned by this bot." }),
  directory: Schema.String.pipe(Schema.optional).annotate({
    description: "Only automations in the project that owns this directory.",
  }),
}).annotate({ identifier: "Automation.ListQuery" })
export type ListQuery = typeof ListQuery.Type

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const AutomationEndpoints = [
  HttpApiEndpoint.post("automation.create", "/api/experimental/automation", {
    payload: CreatePayload,
    success: Schema.Struct({ data: Automation.Info }),
    error: [InvalidRequestError, SessionNotFoundError, ForbiddenError],
  }).annotateMerge(
    annotations(
      "create",
      "Create automation",
      "Create an automation that sends a prompt, runs a Code Mode program, or runs a shell command at a time, every interval, or on a cron. Creating an MCP event watch requires the automation_create tool in a local session; a session ID over HTTP is not a watch authorization.",
    ),
  ),
  HttpApiEndpoint.get("automation.list", "/api/experimental/automation", {
    query: ListQuery,
    success: Schema.Struct({ data: Schema.Array(Automation.Info) }),
    error: [SessionNotFoundError, ForbiddenError, InvalidRequestError],
  }).annotateMerge(annotations("list", "List automations", "List automations, oldest first.")),
  HttpApiEndpoint.get("automation.get", "/api/experimental/automation/:automationID", {
    params,
    success: Schema.Struct({ data: Automation.Info }),
    error: errors,
  }).annotateMerge(annotations("get", "Get automation", "Read one automation.")),
  HttpApiEndpoint.post("automation.pause", "/api/experimental/automation/:automationID/pause", {
    params,
    success: Schema.Struct({ data: Automation.Info }),
    error: errors,
  }).annotateMerge(annotations("pause", "Pause automation", "Stop an automation from running until it is resumed.")),
  HttpApiEndpoint.post("automation.resume", "/api/experimental/automation/:automationID/resume", {
    params,
    success: Schema.Struct({ data: Automation.Info }),
    error: errors,
  }).annotateMerge(
    annotations(
      "resume",
      "Resume automation",
      "Resume a paused automation. A missed `at` runs once; repeating timers resume at their next slot. Event watches request replay from their saved cursor.",
    ),
  ),
  HttpApiEndpoint.post("automation.run", "/api/experimental/automation/:automationID/run", {
    params,
    success: Schema.Struct({ data: Automation.Info }),
    error: [...errors, InvalidRequestError],
  }).annotateMerge(
    annotations(
      "run",
      "Run automation now",
      "Run an active timer automation once now. Its schedule stays as it was, so it still runs at its next slot. Event automations run only when their event arrives.",
    ),
  ),
  HttpApiEndpoint.delete("automation.delete", "/api/experimental/automation/:automationID", {
    params,
    success: HttpApiSchema.NoContent,
    error: errors,
  }).annotateMerge(annotations("delete", "Delete automation", "Delete an automation.")),
  HttpApiEndpoint.patch("automation.update", "/api/experimental/automation/:automationID", {
    params,
    payload: UpdatePayload,
    success: Schema.Struct({ data: Automation.Info }),
    error: [...errors, InvalidRequestError],
  }).annotateMerge(
    annotations(
      "update",
      "Update automation",
      "Patch an automation's name, trigger, prompt, when-busy/report behavior, repeat cap, or limits. Set clearLimits to true to remove both routine limits. A new trigger recomputes the next run from now.",
    ),
  ),
  HttpApiEndpoint.post("automation.stop", "/api/experimental/automation/:automationID/stop", {
    params,
    success: Schema.Struct({ data: Automation.Info }),
    error: [...errors, InvalidRequestError],
  }).annotateMerge(
    annotations(
      "stop",
      "Stop automation run",
      "Interrupt the automation's in-flight run without touching its schedule. Fails when nothing is running.",
    ),
  ),
  HttpApiEndpoint.get("automation.runs", "/api/experimental/automation/:automationID/runs", {
    params,
    success: Schema.Struct({ data: Schema.Array(Automation.RunInfo) }),
    error: errors,
  }).annotateMerge(annotations("runs", "List automation runs", "List recorded executions of an automation, newest first.")),
  HttpApiEndpoint.post("automation.webhook", "/api/experimental/automation/:automationID/webhook", {
    params,
    payload: Schema.optional(Schema.Json),
    success: Schema.Struct({ data: Automation.Info }),
    error: [...errors, InvalidRequestError],
  }).annotateMerge(
    annotations(
      "webhook",
      "Fire automation webhook",
      "Run an automation now when called with its per-routine bearer secret in the Authorization header (Bearer <secret>). This route does not use the server password; the handler verifies the secret before running anything.",
    ),
  ),
] as const

/** Route pattern shared with the authorization bypass for webhook calls. */
export const AUTOMATION_WEBHOOK_PATH = "/api/experimental/automation/:automationID/webhook"

const AUTOMATION_WEBHOOK_URL = /^\/api\/experimental\/automation\/[^/]+\/webhook$/

export function hasAutomationWebhookURL(url: URL) {
  return AUTOMATION_WEBHOOK_URL.test(url.pathname)
}
