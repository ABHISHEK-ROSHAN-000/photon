/* oxlint-disable anti-slop/require-readable-spacing, anti-slop/no-shape-in-symbol-names -- preserve measured source from Bloub b4bb3c1b5f93c7b87a2e8d620f667c4093d97749 */

export { BotEngine, type BotFrame, type Look } from "./engine.js"
export { DEFAULT_EXPRESSION, EXPRESSIONS, type BotExpression, type ExpressionId } from "./expressions.js"
export {
  COLOR_BY_ID,
  COLORS,
  DEFAULT_COLOR,
  DEFAULT_SHAPE,
  SHAPE_BY_ID,
  SHAPES,
  mixHex,
  type ColorId,
  type ShapeId,
} from "./skins.js"
export { NOTIF_BLUE } from "./decor.js"
export {
  MAX_BLOCK,
  MAX_BLOCS,
  MAX_CYCLES,
  MIN_BLOCK,
  STEP,
  blockAt,
  blocksWith,
  clampDuration,
  defaultCycle,
  makeBlock,
  minDurationOf,
  moveBlock,
  nextCycleId,
  offsetOf,
  parseCycles,
  totalDuration,
  uniqueName,
  type Block,
  type Cycle,
} from "./cycles.js"
export { POSES, SEQUENCE, STATE_BY_ID, STATES, type StateDef, type StateId } from "./states.js"
export { DEMI_VIEWBOX, RAYON } from "./repere.js"
export { BASE_SCALE, MAX_ZOOM, MIN_ZOOM, clampZoom, mmss, ticksFor } from "./timeline.js"
export { lookTarget, tourLook, TURN_TIME, type GazeScript } from "./gaze.js"
