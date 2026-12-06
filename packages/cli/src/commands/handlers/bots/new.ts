import { Bot } from "@opencode/schema/bot"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { Effect, Option } from "effect"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { call, makeClient, print, report } from "./client"

const handler = Effect.fn("cli.bots.new")(function* (input: Runtime.Input<typeof Commands.commands.bots.commands.new>) {
  const model = Option.getOrUndefined(input.model)
  const slash = model?.indexOf("/") ?? -1
  if (model !== undefined && slash < 1)
    return yield* Effect.fail(new Error(`Invalid --model "${model}": expected provider/model`))
  const client = yield* makeClient()
  const bot = yield* call((signal) =>
    client.experimental.bot.create(
      {
        name: input.name,
        ...(Option.getOrUndefined(input.description) === undefined
          ? {}
          : { description: Option.getOrUndefined(input.description) }),
        ...(Option.getOrUndefined(input.persona) === undefined
          ? {}
          : { persona: Option.getOrUndefined(input.persona) }),
        ...(model === undefined
          ? {}
          : { model: { providerID: Provider.ID.make(model.slice(0, slash)), id: Model.ID.make(model.slice(slash + 1)) } }),
        ...(Option.getOrUndefined(input.preset) === undefined ? {} : { toolPreset: Option.getOrUndefined(input.preset) }),
        ...(input.primary ? { primary: true } : {}),
      } satisfies Bot.CreateInput,
      { signal },
    ),
  )
  print(`${bot.id}\t${bot.name}`)
})

export default Runtime.handler(Commands.commands.bots.commands.new, (input) =>
  handler(input).pipe(Effect.catch((error) => Effect.sync(() => report(error)))),
)
