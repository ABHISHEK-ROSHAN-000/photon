import { expect, test } from "bun:test"
import { NodeServices } from "@effect/platform-node"
import { Effect, Exit, Option } from "effect"
import { Command } from "effect/cli"
import { Commands } from "../src/commands/commands"

test("routines edit parses every editable routine field and both clear flags", async () => {
  let received: unknown
  const command = Commands.commands.routines.commands.edit.spec.pipe(
    Command.withHandler((input) => Effect.sync(() => void (received = input))),
  )
  const exit = await Effect.runPromise(
    Command.runWith(command, { version: "test", renderErrors: false })([
      "aut_example",
      "--name",
      "Morning brief",
      "--schedule",
      "weekdays at 9am",
      "--prompt",
      "Collect important updates",
      "--when-busy",
      "deliver",
      "--report",
      "silent",
      "--repeat",
      "3",
      "--clear-repeat",
      "--max-steps",
      "5",
      "--max-duration-ms",
      "120000",
      "--clear-limits",
    ]).pipe(Effect.exit, Effect.provide(NodeServices.layer)),
  )

  expect(Exit.isSuccess(exit)).toBe(true)
  expect(received).toMatchObject({
    automationID: "aut_example",
    name: Option.some("Morning brief"),
    schedule: Option.some("weekdays at 9am"),
    prompt: Option.some("Collect important updates"),
    whenBusy: Option.some("deliver"),
    report: Option.some("silent"),
    repeat: Option.some(3),
    clearRepeat: true,
    maxSteps: Option.some(5),
    maxDurationMs: Option.some(120_000),
    clearLimits: true,
  })
})
