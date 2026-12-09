export * as SessionRoutine from "./routine.js"

import { Session } from "@opencode/schema/session"
import type { Schema } from "effect"

const value = (metadata: Session.Metadata | undefined) => {
  const routine = metadata?.routine
  return isJsonObject(routine) ? routine : undefined
}

export const maxSteps = (metadata: Session.Metadata | undefined) => {
  const limit = value(metadata)?.maxSteps
  return typeof limit === "number" && Number.isInteger(limit) && limit >= 0 ? limit : undefined
}

export const maxStepsReached = (metadata: Session.Metadata | undefined) => value(metadata)?.maxStepsReached === true

export const markMaxStepsReached = (metadata: Session.Metadata | undefined) => {
  const routine = value(metadata)
  if (!routine || !metadata) return metadata
  return { ...metadata, routine: { ...routine, maxStepsReached: true } }
}

function isJsonObject(value: Schema.Json | undefined): value is Schema.JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
