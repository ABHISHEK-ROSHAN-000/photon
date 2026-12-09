import { expect, test } from "bun:test"
import { Result, Schema } from "effect"
import { Agent } from "../src/agent.js"
import { Automation, parseScheduleText } from "../src/automation.js"

test("event triggers round-trip producer arguments and omit absent ones", () => {
  const event = { type: "event", server: "ci", event: "build.changed" } as const
  const encode = Schema.encodeSync(Automation.Trigger)
  const decode = Schema.decodeUnknownSync(Automation.Trigger)
  expect(encode({ ...event, args: undefined })).toStrictEqual(event)
  const filtered = { ...event, args: { build: 7 } }
  expect(encode(decode(filtered))).toStrictEqual(filtered)
})

test("automation updates omit an absent clearLimits flag and encode an explicit clear", () => {
  const encode = Schema.encodeSync(Automation.UpdateInput)
  expect(encode({ clearLimits: undefined })).toEqual({})
  expect(encode({ clearLimits: true })).toEqual({ clearLimits: true })
})

test("code results independently keep JSON state, stop, or hand off one prompt", () => {
  for (const value of [
    null,
    {},
    { state: null },
    { done: true },
    { send: { prompt: "ready" } },
    {
      state: { nested: [1, "two"] },
      done: false,
      send: { prompt: "triage", to: { subagent: Agent.ID.make("reviewer") } },
    },
  ])
    expect(Result.getOrThrow(Automation.decodeCodeResult(value))).toEqual(value)
})

test("code results reject unsupported destinations and malformed sends instead of stripping keys", () => {
  for (const send of [
    null,
    [],
    [{ prompt: "one" }, { prompt: "two" }],
    {},
    { prompt: "" },
    { prompt: " \n " },
    { prompt: "x", session: "ses_other" },
    { prompt: "x", to: {} },
    { prompt: "x", to: { session: "ses_other" } },
    { prompt: "x", to: { subagent: "helper", session: "ses_other" } },
    { prompt: "x", to: { subagent: "" } },
    { prompt: "x", to: { newSession: true } },
  ])
    expect(Result.isFailure(Automation.decodeCodeResult({ state: 1, done: true, send }))).toBe(true)
  expect(Result.isFailure(Automation.decodeCodeResult({ done: "yes", send: { prompt: "x" } }))).toBe(true)
})

test("parses plain-word schedules into triggers", () => {
  const now = Date.parse("2026-12-07T00:00:00Z")
  expect(parseScheduleText("in 30m", now)).toEqual({ type: "at", at: "2026-12-07T00:30:00.000Z" })
  expect(parseScheduleText("30m", now)).toEqual({ type: "every", every: "30 minutes" })
  expect(parseScheduleText("every 2 hours", now)).toEqual({ type: "every", every: "120 minutes" })
  expect(parseScheduleText("every monday 9am", now)).toEqual({ type: "cron", cron: "0 9 * * 1" })
  expect(parseScheduleText("weekdays at 9:30pm", now)).toEqual({ type: "cron", cron: "30 21 * * 1,2,3,4,5" })
  expect(parseScheduleText("every day at 7am", now)).toEqual({ type: "cron", cron: "0 7 * * *" })
  expect(parseScheduleText("monday, wednesday at 9am", now)).toEqual({ type: "cron", cron: "0 9 * * 1,3" })
  expect(parseScheduleText("0 9 * * MON-FRI", now)).toEqual({ type: "cron", cron: "0 9 * * MON-FRI" })
  expect(parseScheduleText("2026-12-25T09:00:00", now)).toEqual({ type: "at", at: "2026-12-25T09:00:00" })
  expect(parseScheduleText("heartbeat 30m", now)).toEqual({ type: "heartbeat", every: "30 minutes" })
  expect(parseScheduleText("whenever the moon is full", now)).toBeUndefined()
  expect(parseScheduleText("every", now)).toBeUndefined()
})
