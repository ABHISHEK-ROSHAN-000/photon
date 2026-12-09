import { expect } from "bun:test"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { Job } from "@opencode/core/job"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionSchema } from "@opencode/core/session/schema"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

const parentSessionID = SessionSchema.ID.make("ses_delegation_parent")
const childSessionID = SessionSchema.ID.make("ses_delegation_child")
const targetSessionID = SessionSchema.ID.make("ses_delegation_target")

it.effect("waits for a busy target session before resuming a queued delegation", () =>
  Effect.gen(function* () {
    const captured = yield* Deferred.make<Job.StartInput>()
    const waiting = yield* Deferred.make<SessionSchema.ID>()
    const release = yield* Deferred.make<void>()
    let resumed = false
    const jobs: Pick<Job.Interface, "start" | "isCancelled"> = {
      start: (input) => Deferred.succeed(captured, input).pipe(Effect.as({
        id: input.id,
        type: input.type,
        status: "running",
        started_at: 0,
      })),
      isCancelled: () => Effect.succeed(false),
    }
    const execution: Pick<SessionExecution.Interface, "resume" | "interrupt" | "awaitIdle"> = {
      awaitIdle: (sessionID) => Deferred.succeed(waiting, sessionID).pipe(Effect.andThen(Deferred.await(release))),
      resume: () => Effect.sync(() => void (resumed = true)),
      interrupt: () => Effect.succeed(false),
    }
    const recovery = {
      kind: "subagent" as const,
      parentSessionID,
      childSessionID,
      agent: "Research",
      description: "Compare pricing",
      waitForSessionID: targetSessionID,
    }

    yield* SubagentJob.start(jobs, execution, recovery)
    const input = yield* Deferred.await(captured)
    const fiber = yield* input.run.pipe(Effect.forkChild({ startImmediately: true }))
    expect(yield* Deferred.await(waiting)).toBe(targetSessionID)
    expect(resumed).toBe(false)

    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(fiber)
    expect(resumed).toBe(true)
  }),
)
