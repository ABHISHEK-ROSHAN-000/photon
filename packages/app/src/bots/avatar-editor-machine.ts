export type PlaybackState = { status: "paused" } | { status: "playing" }

export type PlaybackEvent = { type: "toggle" } | { type: "paused" }

export type TimelineInteraction =
  | { status: "idle" }
  | { status: "dragging"; from: number; to: number; startX: number; dx: number; moved: boolean }
  | { status: "resizing"; index: number; startX: number; startDuration: number }
  | { status: "scrubbing" }

export type TimelineInteractionEvent =
  | { type: "drag.started"; from: number; startX: number }
  | { type: "drag.moved"; clientX: number; to: number }
  | { type: "resize.started"; index: number; startX: number; startDuration: number }
  | { type: "scrub.started" }
  | { type: "interaction.ended" }

export type CycleDialogState =
  | { status: "closed" }
  | { status: "naming"; mode: "create"; draft: string }
  | { status: "naming"; mode: "rename"; cycleID: string; draft: string }
  | { status: "confirming-remove"; cycleID: string }

export type CycleDialogEvent =
  | { type: "name.opened"; mode: "create"; draft: string }
  | { type: "name.opened"; mode: "rename"; cycleID: string; draft: string }
  | { type: "name.changed"; value: string }
  | { type: "name.submitted"; value: string }
  | { type: "remove.opened"; cycleID: string }
  | { type: "remove.confirmed" }
  | { type: "dismissed" }

export type CycleDialogEffect =
  | { type: "cycle.created"; name: string }
  | { type: "cycle.renamed"; cycleID: string; name: string }
  | { type: "cycle.removed"; cycleID: string }

export type CycleDialogTransition = { state: CycleDialogState; effect?: CycleDialogEffect }

export function transitionPlayback(state: PlaybackState, event: PlaybackEvent): PlaybackState {
  if (event.type === "paused") {
    if (state.status === "paused") return state

    return { status: "paused" }
  }

  return state.status === "playing" ? { status: "paused" } : { status: "playing" }
}

export function transitionTimelineInteraction(
  state: TimelineInteraction,
  event: TimelineInteractionEvent,
): TimelineInteraction {
  if (event.type === "drag.started") {
    if (state.status !== "idle") return state

    return { status: "dragging", from: event.from, to: event.from, startX: event.startX, dx: 0, moved: false }
  }

  if (event.type === "drag.moved") {
    if (state.status !== "dragging") return state
    const dx = event.clientX - state.startX

    if (!state.moved && Math.abs(dx) <= 4) return state

    if (state.moved && state.dx === dx && state.to === event.to) return state

    return { ...state, dx, moved: true, to: event.to }
  }

  if (event.type === "resize.started") {
    if (state.status !== "idle") return state

    return {
      status: "resizing",
      index: event.index,
      startX: event.startX,
      startDuration: event.startDuration,
    }
  }

  if (event.type === "scrub.started") {
    if (state.status !== "idle") return state

    return { status: "scrubbing" }
  }

  if (state.status === "idle") return state

  return { status: "idle" }
}

export function transitionCycleDialog(
  state: CycleDialogState,
  event: CycleDialogEvent,
): CycleDialogTransition {
  if (event.type === "name.opened") {
    if (state.status !== "closed") return { state }

    if (event.mode === "create") return { state: { status: "naming", mode: event.mode, draft: event.draft } }

    return { state: { status: "naming", mode: event.mode, cycleID: event.cycleID, draft: event.draft } }
  }

  if (event.type === "name.changed") {
    if (state.status !== "naming" || state.draft === event.value) return { state }

    return { state: { ...state, draft: event.value } }
  }

  if (event.type === "name.submitted") {
    if (state.status !== "naming") return { state }
    const name = event.value.trim()

    if (!name) return { state }

    if (state.mode === "create") return { state: { status: "closed" }, effect: { type: "cycle.created", name } }

    return { state: { status: "closed" }, effect: { type: "cycle.renamed", cycleID: state.cycleID, name } }
  }

  if (event.type === "remove.opened") {
    if (state.status !== "closed") return { state }

    return { state: { status: "confirming-remove", cycleID: event.cycleID } }
  }

  if (event.type === "remove.confirmed") {
    if (state.status !== "confirming-remove") return { state }

    return { state: { status: "closed" }, effect: { type: "cycle.removed", cycleID: state.cycleID } }
  }

  if (state.status === "closed") return { state }

  return { state: { status: "closed" } }
}
