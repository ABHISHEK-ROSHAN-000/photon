import { Bot } from "@opencode/core/bot"
import { BotNotFoundError, InvalidRequestError } from "@opencode/protocol/errors"
import type { RemovePayload } from "@opencode/protocol/groups/bot"
import { Effect } from "effect"
import { HttpApiSchema } from "effect/http-api"

/** `bot.*` in the `server.experimental` group. */
export const makeBot = Effect.gen(function* () {
  const bots = yield* Bot.Service

  const managed = <A>(effect: Effect.Effect<A, Bot.NotFoundError | Bot.InvalidError>) =>
    effect.pipe(
      Effect.catchTags({
        "Bot.NotFoundError": (error) => Effect.fail(missingBot(error)),
        "Bot.InvalidError": (error) => Effect.fail(invalid(error)),
      }),
    )

  return {
    list: () => bots.roster().pipe(Effect.map((data) => ({ data }))),
    create: (payload: Bot.CreateInput) =>
      bots.create(payload).pipe(
        Effect.map((data) => ({ data })),
        Effect.catchTags({
          "Bot.NotFoundError": (error) => Effect.fail(missingBot(error)),
          "Bot.InvalidError": (error) => Effect.fail(invalid(error)),
        }),
      ),
    get: (id: Bot.ID) => managed(bots.get(id).pipe(Effect.map((data) => ({ data })))),
    update: (id: Bot.ID, payload: Bot.UpdateInput) =>
      managed(bots.update(id, payload).pipe(Effect.map((data) => ({ data })))),
    remove: (id: Bot.ID, payload: RemovePayload) =>
      managed(bots.remove(id, payload.replacementID).pipe(Effect.as(HttpApiSchema.NoContent.make()))),
    prompt: (id: Bot.ID, payload: Bot.PromptInput) =>
      managed(
        bots
          .prompt(id, {
            ...(payload.id === undefined ? {} : { id: payload.id }),
            text: payload.text,
          })
          .pipe(Effect.map((data) => ({ data }))),
      ),
    interrupt: (id: Bot.ID) => managed(bots.interrupt(id).pipe(Effect.map((interrupted) => ({ data: { interrupted } })))),
    reset: (id: Bot.ID, payload: Bot.ResetInput | undefined) =>
      managed(bots.reset(id, payload ?? {}).pipe(Effect.map((data) => ({ data })))),
    setPrimary: (id: Bot.ID) => managed(bots.setPrimary(id).pipe(Effect.map((data) => ({ data })))),
    pending: (id: Bot.ID) => managed(bots.pending(id).pipe(Effect.map((data) => ({ data })))),
    log: (id: Bot.ID) => managed(bots.log(id).pipe(Effect.map((data) => ({ data })))),
    history: (id: Bot.ID) => managed(bots.history(id).pipe(Effect.map((data) => ({ data })))),
    delegations: (id: Bot.ID) => managed(bots.delegations(id).pipe(Effect.map((data) => ({ data })))),
  }
})

function missingBot(error: { readonly botID: Bot.ID }) {
  return new BotNotFoundError({ botID: error.botID, message: `Bot not found: ${error.botID}` })
}

function invalid(error: { readonly message: string }) {
  return new InvalidRequestError({ message: error.message, kind: "bot" })
}
