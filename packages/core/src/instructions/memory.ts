export * as MemoryInstructions from "./memory.js"

import { Effect, Schema } from "effect"
import { Instructions } from "./index.js"

const key = Instructions.Key.make("core/memory")
const codec = Schema.toCodecJson(Schema.String)

/**
 * The frozen memory snapshot for a bot session. Captured by the Memory service
 * at session start; the read here returns that same text for the whole session,
 * so the initial render is the only one that matters in practice.
 */
export const make = (snapshot: string): Instructions.List =>
  Instructions.make({
    key,
    codec,
    read: Effect.succeed(snapshot ? snapshot : Instructions.removed),
    render: {
      initial: (current) => current,
      changed: (previous, current) => (previous === current ? undefined : current),
    },
  })
