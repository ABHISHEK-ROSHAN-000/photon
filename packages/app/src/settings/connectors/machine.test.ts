import { describe, expect, test } from "bun:test"
import {
  INITIAL_CONNECTORS_STATE,
  selectConnectorsView,
  transition,
  type ConnectorsEffect,
  type ConnectorsEvent,
  type ConnectorsState,
} from "./machine"

function replay(events: ConnectorsEvent[], state: ConnectorsState = INITIAL_CONNECTORS_STATE) {
  return events.reduce<{ state: ConnectorsState; effects: ConnectorsEffect[] }>(
    (step, event) => {
      const next = transition(step.state, event)

      return { state: next.state, effects: [...step.effects, ...next.effects] }
    },
    { state, effects: [] },
  )
}

const connectedNow: ConnectorsEvent[] = [
  {
    type: "loaded",
    status: { state: "connected", account: "you@example.com", connectedAt: 123 },
  },
]

describe("connectors machine", () => {
  test("loading a connected status shows the account", () => {
    const result = replay(connectedNow)
    expect(result.state.status).toBe("connected")
    expect(selectConnectorsView(result.state)).toMatchObject({ phase: "connected", canConnect: false })
  })

  test("submit begins the sign-in and started opens the browser once", () => {
    const disconnected = replay([{ type: "loaded", status: { state: "disconnected" } }])
    const submitted = replay([{ type: "submit", attempt: 2 }], disconnected.state)

    expect(submitted.state).toEqual({ status: "connecting", attempt: 2 })
    expect(submitted.effects).toEqual([{ type: "connect.begin", attempt: 2 }])

    const started = replay([{ type: "started", attempt: 2, authUrl: "https://accounts.google.com/x" }], submitted.state)

    expect(started.effects).toEqual([{ type: "browser.open", url: "https://accounts.google.com/x" }])

    // A stale result from an earlier attempt must not open a browser or change phase.
    const stale = transition(started.state, { type: "started", attempt: 1, authUrl: "https://stale.example" })
    expect(stale.state).toBe(started.state)
    expect(stale.effects).toEqual([])
  })

  test("while connecting, a disconnected snapshot never clobbers the waiting phase", () => {
    const connecting = replay([
      { type: "loaded", status: { state: "disconnected" } },
      { type: "submit", attempt: 2 },
    ])

    const ignored = transition(connecting.state, { type: "loaded", status: { state: "disconnected" } })
    expect(ignored.state).toBe(connecting.state)

    const done = transition(connecting.state, {
      type: "loaded",
      status: { state: "connected", account: "you@example.com" },
    })

    expect(done.state.status).toBe("connected")
  })

  test("cancel returns to disconnected and asks the daemon to stop the sign-in", () => {
    const connecting = replay([
      { type: "loaded", status: { state: "disconnected" } },
      { type: "submit", attempt: 2 },
    ])

    const cancelled = transition(connecting.state, { type: "cancel" })
    expect(cancelled.state).toEqual({ status: "disconnected" })
    expect(cancelled.effects).toEqual([{ type: "connect.cancel" }])
  })

  test("health and disconnect walk their phases and settle back to disconnected", () => {
    const connected = replay(connectedNow)
    const checking = replay([{ type: "healthSubmit", attempt: 5 }], connected.state)
    expect(checking.state).toMatchObject({ status: "connected", health: "checking" })
    expect(checking.effects).toEqual([{ type: "health.check", attempt: 5 }])

    const healthy = transition(checking.state, { type: "healthDone", attempt: 5, ok: true, account: "you@example.com" })
    expect(healthy.state).toMatchObject({ status: "connected", health: "ok" })

    const confirm = transition(healthy.state, { type: "disconnectSubmit" })
    expect(confirm.state).toMatchObject({ status: "connected", confirmDisconnect: true })
    const unconfirmed = transition(confirm.state, { type: "disconnectCancel" })
    expect(unconfirmed.state).toMatchObject({ status: "connected", confirmDisconnect: false })

    const done = transition(unconfirmed.state, { type: "disconnectDone" })
    expect(done.state).toEqual({ status: "disconnected" })
  })
})
