export * as AutomationTools from "./automation.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { isRunSession, parseScheduleText } from "@opencode/schema/automation"
import { Bot } from "@opencode/schema/bot"
import { NonNegativeInt, optional } from "@opencode/schema/schema"
import { absurd, DateTime, Effect, Option, Schema } from "effect"
import { Automation } from "../../automation.js"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Environment } from "../../environment/index.js"
import { Permission } from "../../permission.js"
import PROMPT_AUTOMATION from "../../plugin/command/automation.txt"
import { Session } from "../../session.js"
import type { SessionSchema } from "../../session/schema.js"

/** An automation as the model reads it, with times in the automation's own zone. */
export const View = Schema.Struct({
  id: Automation.ID,
  name: Schema.String,
  trigger: Automation.Trigger,
  tz: Schema.String,
  status: Automation.Status,
  nextDueAt: Schema.String.pipe(optional),
  expires: Schema.String.pipe(optional),
  runCount: Schema.Number,
  lastRunAt: Schema.String.pipe(optional),
  lastOutcome: Automation.Outcome.pipe(optional),
  action: Automation.Action,
  lastOutput: Schema.String.pipe(optional),
  state: Schema.Json.pipe(optional),
})
export type View = typeof View.Type

const ListOutput = Schema.Struct({
  now: Schema.String.annotate({ description: "The current time, in UTC." }),
  automations: Schema.Array(View),
})

export const IDInput = Schema.Struct({
  id: Automation.ID.annotate({ description: "Automation id from automation.list." }),
})

const RemoveOutput = Schema.Struct({ id: Automation.ID, removed: Schema.Boolean })

const RoutineInput = Schema.Struct({
  action: Schema.Literals(["create", "list", "update", "pause", "resume", "run", "stop", "remove", "runs"]).annotate({
    description: "create and list its routines, update/pause/resume/run/stop/remove one by id, or read one routine's run history with runs.",
  }),
  id: Automation.ID.pipe(optional).annotate({ description: "Routine id from action=list. Required except for create/list." }),
  name: Schema.String.pipe(optional),
  schedule: Schema.String.pipe(optional).annotate({
    description:
      'Schedule in plain words: "every monday 9am", "weekdays at 9am", "every 2h", "in 30m" (once), "30m" (recurring), "heartbeat 30m" (recurring, only while you are idle), a 5-field cron expression, or an ISO timestamp.',
  }),
  prompt: Schema.String.pipe(optional).annotate({
    description: "Self-contained task for the future run. Runs cannot ask questions, so include everything needed.",
  }),
  repeat: NonNegativeInt.pipe(optional).annotate({ description: "Maximum number of runs, then the routine completes. Omit for unbounded." }),
  whenBusy: Automation.WhenBusy.pipe(optional),
  report: Automation.Report.pipe(optional),
  maxSteps: NonNegativeInt.pipe(optional),
  maxDurationMs: NonNegativeInt.pipe(optional),
})

const RoutineOutput = Schema.Struct({
  message: Schema.String,
  routine: View.pipe(optional),
  routines: Schema.Array(View).pipe(optional),
  runs: Schema.Array(Automation.RunInfo).pipe(optional),
})

export const Plugin = {
  id: "opencode.tool.automation",
  effect: Effect.fn("AutomationTools.Plugin")(function* (ctx: Context) {
    const environment = yield* Environment.Service
    // Automations target the server Location (not a workspace sandbox), so none of their tools or
    // the command that creates them belong in a confined workspace environment. Bare server
    // Locations (id === localID, local === false) keep prompt automations.
    if (environment.id !== Environment.localID) return
    const config = yield* Config.Service
    const automations = yield* Automation.Service
    const sessions = yield* Session.Service
    // Internal plugins are not re-run on config changes, so reload the tools and the command instead.
    const loaded = yield* ConfigEntryObserver.observe(
      config,
      ctx.event,
      Effect.andThen(ctx.tool.reload(), ctx.command.reload()),
      (entries) => Config.latest(entries, "automations") ?? true,
    )
    const enabled = () => Config.latest(loaded.entries, "automations") ?? true

    // A request keeps the tools it started with after config reloads, so each call rechecks config where the
    // calling Session lives, and returns that Session for scoping.
    const caller = (sessionID: SessionSchema.ID) =>
      Effect.gen(function* () {
        const session = yield* sessions.get(sessionID)
        const on = yield* automations
          .enabled(session.location.directory)
          .pipe(Effect.catchTag("FileSystem.DirectoryNotFoundError", () => Effect.succeed(false)))
        if (!on) return yield* new Automation.DisabledError()
        return session
      })
    // Tools act only on automations in the calling Session's project.
    const owned = (id: Automation.ID, sessionID: SessionSchema.ID) =>
      Effect.gen(function* () {
        const session = yield* caller(sessionID)
        return yield* automations.get(id, { projectID: session.projectID })
      })
    const failure = (error: { readonly message: string }) => new ToolFailure({ message: error.message, error })

    yield* ctx.tool
      .transform((editor) => {
        if (!enabled()) return
        editor.namespace({
          name: "automation",
          description:
            "Schedule recurring or one-off jobs (cron jobs, timers, reminders). Each one runs a prompt or Code Mode action at a time, every interval, on a cron or when a connected MCP server pushes an event. Use these when the user asks you to schedule, remind, repeat or check back on something, instead of waiting, sleeping or polling.",
        })
        editor.add({
          name: "create",
          description:
            "Create an automation that runs a prompt, a Code Mode script, or a shell command once at a set time, on an interval, on a cron, or when an MCP server sends an event.",
          input: Automation.Request,
          output: View,
          options: { namespace: "automation", codemode: true },
          execute: (input, context) =>
            automations
              .create({ ...input, sessionID: context.sessionID }, Permission.invocation(context))
              .pipe(Effect.map(changed("Created")), Effect.mapError(failure)),
        })
        editor.add({
          name: "list",
          description: "List this project's automations with their status and next run, and the current time.",
          input: Schema.Struct({}),
          output: ListOutput,
          options: { namespace: "automation", codemode: { idempotent: true } },
          execute: (_, context) =>
            Effect.gen(function* () {
              const session = yield* caller(context.sessionID)
              const now = DateTime.formatIso(yield* DateTime.now)
              const list = (yield* automations.list({ projectID: session.projectID })).map(toView)
              return {
                output: { now, automations: list },
                content: [`Now: ${now}`, ...(list.length === 0 ? ["No automations."] : list.map(summary))].join("\n"),
              }
            }).pipe(Effect.mapError(failure)),
        })
        editor.add({
          name: "pause",
          description: "Pause an automation. It keeps its settings and does not run until resumed.",
          input: IDInput,
          output: View,
          options: { namespace: "automation", codemode: true },
          execute: (input, context) =>
            owned(input.id, context.sessionID).pipe(
              Effect.andThen(automations.pause(input.id)),
              Effect.map(changed("Paused")),
              Effect.mapError(failure),
            ),
        })
        editor.add({
          name: "resume",
          description:
            "Resume a paused automation. A missed `at` runs once; repeating timers resume at their next slot. Event watches request replay from their saved cursor.",
          input: IDInput,
          output: View,
          options: { namespace: "automation", codemode: true },
          execute: (input, context) =>
            owned(input.id, context.sessionID).pipe(
              Effect.andThen(automations.resume(input.id)),
              Effect.map(changed("Resumed")),
              Effect.mapError(failure),
            ),
        })
        editor.add({
          name: "delete",
          description: "Delete an automation for good.",
          input: IDInput,
          output: RemoveOutput,
          options: { namespace: "automation", codemode: true },
          execute: (input, context) =>
            owned(input.id, context.sessionID).pipe(
              Effect.andThen(automations.remove(input.id)),
              Effect.as({ output: { id: input.id, removed: true }, content: `Deleted automation ${input.id}.` }),
              Effect.mapError(failure),
            ),
        })
        editor.add({
          name: "routine",
          description:
            "Manage this bot's routines with one tool. action='create' schedules a self-contained prompt in plain words ('every monday 9am', 'in 30m', 'every 2h'); 'list' shows routines with status, next run, and last result; 'update' changes name/schedule/prompt/behavior; 'pause'/'resume'/'run'/'stop'/'remove' act on one routine by id (always list first — never guess ids); 'runs' reads a routine's execution history (outcome and output per run). Routine runs execute in a fresh hidden session with your persona and tools, cannot ask questions, and report back to this conversation as <routine-result>. Routines created from a bot session automatically belong to that bot.",
          input: RoutineInput,
          output: RoutineOutput,
          options: { codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (isRunSession(context.sessionID)) {
                return yield* new ToolFailure({ message: "Routines cannot create or manage other routines" })
              }
              const session = yield* caller(context.sessionID)
              const botIDRaw = session.metadata?.botID
              const botID = typeof botIDRaw === "string" && botIDRaw.startsWith("bot_") ? Bot.ID.make(botIDRaw) : undefined
              const limits = {
                ...(input.maxSteps === undefined ? {} : { maxSteps: input.maxSteps }),
                ...(input.maxDurationMs === undefined ? {} : { maxDurationMs: input.maxDurationMs }),
              }
              const id = input.id

              switch (input.action) {
                case "create": {
                  if (!input.schedule || !input.prompt) {
                    return yield* new ToolFailure({ message: "create requires both schedule and prompt" })
                  }
                  const trigger = parseScheduleText(input.schedule, Date.now())
                  if (!trigger) {
                    return yield* new ToolFailure({
                      message: `Could not parse schedule "${input.schedule}". Use forms like "every monday 9am", "in 30m", "every 2h", or cron "0 9 * * *".`,
                    })
                  }
                  const info = yield* automations.create(
                    {
                      name: input.name ?? input.prompt.slice(0, 48),
                      ...(botID ? { botID } : {}),
                      sessionID: context.sessionID,
                      trigger,
                      action: { type: "prompt", prompt: input.prompt, to: { session: context.sessionID } },
                      whenBusy: input.whenBusy,
                      report: input.report,
                      repeat: input.repeat,
                      limits: Object.keys(limits).length ? limits : undefined,
                    },
                    Permission.invocation(context),
                  )
                  const view = toView(info)
                  return { output: { message: `Created: ${summary(view)}`, routine: view }, content: `Created: ${summary(view)}` }
                }
                case "list": {
                  const rows = yield* automations.list(botID ? { botID } : { projectID: session.projectID })
                  const views = rows.map(toView)
                  return {
                    output: { message: `${views.length} routine(s)`, routines: views },
                    content: views.length ? views.map(summary).join("\n") : "No routines.",
                  }
                }
                case "update": {
                  if (!id) return yield* new ToolFailure({ message: `${input.action} requires id — list routines first` })
                  yield* owned(id, context.sessionID)
                  const trigger = input.schedule ? parseScheduleText(input.schedule, Date.now()) : undefined
                  if (input.schedule && !trigger) {
                    return yield* new ToolFailure({
                      message: `Could not parse schedule "${input.schedule}". Use forms like "every monday 9am", "in 30m", "every 2h", or cron "0 9 * * *".`,
                    })
                  }
                  const info = yield* automations.update(id, {
                    name: input.name,
                    prompt: input.prompt,
                    trigger,
                    whenBusy: input.whenBusy,
                    report: input.report,
                    repeat: input.repeat,
                    limits: Object.keys(limits).length ? limits : undefined,
                  })
                  const view = toView(info)
                  return { output: { message: `Updated: ${summary(view)}`, routine: view }, content: `Updated: ${summary(view)}` }
                }
                case "pause": {
                  if (!id) return yield* new ToolFailure({ message: `${input.action} requires id — list routines first` })
                  yield* owned(id, context.sessionID)
                  const view = toView(yield* automations.pause(id))
                  return { output: { message: `Paused: ${summary(view)}`, routine: view }, content: `Paused: ${summary(view)}` }
                }
                case "resume": {
                  if (!id) return yield* new ToolFailure({ message: `${input.action} requires id — list routines first` })
                  yield* owned(id, context.sessionID)
                  const view = toView(yield* automations.resume(id))
                  return { output: { message: `Resumed: ${summary(view)}`, routine: view }, content: `Resumed: ${summary(view)}` }
                }
                case "run": {
                  if (!id) return yield* new ToolFailure({ message: `${input.action} requires id — list routines first` })
                  yield* owned(id, context.sessionID)
                  const view = toView(yield* automations.runNow(id))
                  return { output: { message: `Started: ${summary(view)}`, routine: view }, content: `Started: ${summary(view)}` }
                }
                case "stop": {
                  if (!id) return yield* new ToolFailure({ message: `${input.action} requires id — list routines first` })
                  yield* owned(id, context.sessionID)
                  const view = toView(yield* automations.stopRun(id))
                  return { output: { message: `Stopped run: ${summary(view)}`, routine: view }, content: `Stopped run: ${summary(view)}` }
                }
                case "remove": {
                  if (!id) return yield* new ToolFailure({ message: `${input.action} requires id — list routines first` })
                  yield* owned(id, context.sessionID)
                  yield* automations.remove(id)
                  return {
                    output: { message: `Deleted automation ${id}.` },
                    content: `Deleted automation ${id}.`,
                  }
                }
                case "runs": {
                  if (!id) return yield* new ToolFailure({ message: `${input.action} requires id — list routines first` })
                  yield* owned(id, context.sessionID)
                  const runs = yield* automations.runs(id)
                  return {
                    output: { message: `${runs.length} run(s)`, runs },
                    content: runs.length
                      ? runs
                          .map(
                            (run) =>
                              `#${run.runNumber} ${run.outcome} ${DateTime.formatIso(run.startedAt)}${run.output ? ` — ${clip(run.output)}` : ""}`,
                          )
                          .join("\n")
                      : "No runs yet.",
                  }
                }
              }
            }).pipe(Effect.mapError(failure)),
        })
      })
      .pipe(Effect.orDie)

    yield* ctx.command.transform((editor) => {
      if (!enabled()) return
      editor.add({
        name: "automation",
        description: "create an automation, or list, pause, resume and delete this project's automations",
        execute: (input) =>
          ctx.session
            .prompt({
              ...input.prompt,
              sessionID: input.sessionID,
              text: PROMPT_AUTOMATION.replaceAll("$ARGUMENTS", () => input.prompt.text.trim()),
              delivery: input.delivery,
            })
            .pipe(Effect.asVoid),
      })
    })
  }),
}

/** What a tool returns for the automation it created, paused or resumed. */
function changed(verb: string) {
  return (info: Automation.Info) => {
    const view = toView(info)
    return { output: view, content: `${verb}: ${summary(view)}` }
  }
}

/** One line per automation, for models that read tool content rather than output (Code Mode off). */
function summary(view: View) {
  const trigger = triggerSummary(view.trigger)
  const action = actionSummary(view.action)
  return [
    `${view.id} "${view.name}": ${trigger} (${view.tz})`,
    view.status,
    view.nextDueAt && `next ${view.nextDueAt}`,
    view.expires && `expires ${view.expires}`,
    action,
    view.lastOutput && `output: ${JSON.stringify(clip(view.lastOutput))}`,
  ]
    .filter(Boolean)
    .join(", ")
}

function triggerSummary(trigger: Automation.Trigger) {
  switch (trigger.type) {
    case "at":
      return `at ${trigger.at}`
    case "every":
      return `every ${trigger.every}`
    case "heartbeat":
      return `heartbeat every ${trigger.every} (only while idle)`
    case "cron":
      return `cron "${trigger.cron}"`
    case "event":
      return `on ${trigger.server} ${trigger.event}`
    default:
      return absurd<string>(trigger)
  }
}

function actionSummary(action: Automation.Action) {
  switch (action.type) {
    case "prompt":
      return `prompt ${action.to.session ?? `subagent ${action.to.subagent}`}: ${JSON.stringify(clip(action.prompt))}`
    case "shell":
      return `shell: ${JSON.stringify(clip(action.command))}`
    case "code":
      return `code: ${JSON.stringify(
        clip(
          action.code
            .split("\n")
            .find((line) => line.trim() !== "")
            ?.trim() ?? "",
        ),
      )}`
    default:
      return absurd<string>(action)
  }
}

function clip(text: string) {
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

function toView(info: Automation.Info): View {
  const local = (time: DateTime.Utc | undefined) => {
    if (time === undefined) return undefined
    return Option.match(DateTime.zoneMakeNamed(info.tz), {
      onNone: () => DateTime.formatIso(time),
      onSome: (zone) => DateTime.formatIsoOffset(DateTime.setZone(time, zone)),
    })
  }
  return {
    id: info.id,
    name: info.name,
    trigger: info.trigger,
    tz: info.tz,
    action: info.action,
    status: info.status,
    nextDueAt: local(info.nextDueAt),
    expires: local(info.expires),
    runCount: info.runCount,
    lastRunAt: local(info.lastRunAt),
    lastOutcome: info.lastOutcome,
    lastOutput: info.lastOutput,
    state: info.state,
  }
}
