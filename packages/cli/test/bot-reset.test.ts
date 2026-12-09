import { expect, test } from "bun:test"
import { NodeServices } from "@effect/platform-node"
import { Effect, Exit } from "effect"
import { Command } from "effect/cli"
import { Commands } from "../src/commands/commands"

test.each([
  { args: ["bot_example"], purge: false },
  { args: ["bot_example", "--purge"], purge: true },
])("bots reset parses $args", async ({ args, purge }) => {
  let received: unknown
  const command = Commands.commands.bots.commands.reset.spec.pipe(
    Command.withHandler((input) => Effect.sync(() => void (received = input))),
  )
  const exit = await Effect.runPromise(
    Command.runWith(command, { version: "test", renderErrors: false })(args).pipe(
      Effect.exit,
      Effect.provide(NodeServices.layer),
    ),
  )

  expect(Exit.isSuccess(exit)).toBe(true)
  expect(received).toEqual({ botID: "bot_example", purge })
})
