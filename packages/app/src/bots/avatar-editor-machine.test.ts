import { describe, expect, test } from "bun:test"
import {
  transitionCycleDialog,
  transitionTimelineInteraction,
  type CycleDialogState,
  type TimelineInteraction,
} from "./avatar-editor-machine"

describe("bot avatar editor interactions", () => {
  test("pointer movement cannot restart a drag after its interaction ended", () => {
    const idle: TimelineInteraction = { status: "idle" }
    const dragging = transitionTimelineInteraction(idle, { type: "drag.started", from: 1, startX: 20 })

    expect(transitionTimelineInteraction(dragging, { type: "drag.moved", clientX: 23, to: 1 })).toBe(dragging)

    const moved = transitionTimelineInteraction(dragging, { type: "drag.moved", clientX: 25, to: 2 })
    expect(moved).toMatchObject({ status: "dragging", from: 1, to: 2, dx: 5, moved: true })

    const ended = transitionTimelineInteraction(moved, { type: "interaction.ended" })
    expect(ended).toEqual({ status: "idle" })
    expect(transitionTimelineInteraction(ended, { type: "drag.moved", clientX: 40, to: 3 })).toBe(ended)
  })

  test("cycle naming trims submitted names and applies only a valid open dialog", () => {
    const closed: CycleDialogState = { status: "closed" }
    const opened = transitionCycleDialog(closed, { type: "name.opened", mode: "create", draft: "My cycle" })

    expect(opened.state).toEqual({ status: "naming", mode: "create", draft: "My cycle" })
    expect(transitionCycleDialog(opened.state, { type: "name.submitted", value: "  " })).toEqual({ state: opened.state })
    expect(transitionCycleDialog(opened.state, { type: "name.submitted", value: "  My animation  " })).toEqual({
      state: closed,
      effect: { type: "cycle.created", name: "My animation" },
    })
  })
})
