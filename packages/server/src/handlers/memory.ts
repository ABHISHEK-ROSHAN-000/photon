import { Memory } from "@opencode/core/memory"
import { InvalidRequestError } from "@opencode/protocol/errors"
import type { ListQuery, SearchPayload } from "@opencode/protocol/groups/memory"
import { Effect } from "effect"

/** `memory.*` in the `server.experimental` group. Stores are global files; botID selects a bot's private stores. */
export const makeMemory = Effect.gen(function* () {
  const memory = yield* Memory.Service

  return {
    list: (query: ListQuery) => memory.list(query).pipe(Effect.map((data) => ({ data }))),
    apply: (payload: Memory.ApplyInput) =>
      memory.apply(payload).pipe(
        Effect.map((data) => ({ data })),
        Effect.catchTags({
          "Memory.InvalidError": (error) => Effect.fail(new InvalidRequestError({ message: error.message, kind: "memory" })),
          "Memory.OverflowError": (error) => Effect.fail(new InvalidRequestError({ message: error.message, kind: "memory" })),
        }),
      ),
    search: (payload: SearchPayload) => memory.search(payload).pipe(Effect.map((data) => ({ data }))),
  }
})
