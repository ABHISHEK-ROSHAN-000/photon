export interface ConnectorStatusView {
  readonly state: "disconnected" | "connecting" | "connected" | "error"
  readonly account?: string
  readonly error?: string
  readonly connectedAt?: number
}

export type ConnectorsState =
  | { status: "loading"; attempt: number }
  | { status: "disconnected"; error?: string }
  | {
      status: "connecting"
      attempt: number
      authUrl?: string
      redirect:
        | { status: "idle" }
        | { status: "submitting" }
        | { status: "accepted" }
        | { status: "error"; message: string }
    }
  | {
      status: "connected"
      attempt: number
      account?: string
      connectedAt?: number
      health: "unknown" | "checking" | "ok" | "failed"
      healthError?: string
      confirmDisconnect: boolean
    }
  | { status: "error"; message: string }

export type ConnectorsEvent =
  | { type: "loaded"; status: ConnectorStatusView }
  | { type: "loadFailed"; message: string }
  | { type: "submit"; attempt: number }
  | { type: "started"; attempt: number; authUrl: string }
  | { type: "connectFailed"; attempt: number; message: string }
  | { type: "redirectSubmit"; attempt: number; url: string }
  | { type: "redirectAccepted"; attempt: number }
  | { type: "redirectFailed"; attempt: number; message: string }
  | { type: "cancel" }
  | { type: "updated" }
  | { type: "healthSubmit"; attempt: number }
  | { type: "healthDone"; attempt: number; ok: boolean; account?: string; error?: string }
  | { type: "disconnectSubmit" }
  | { type: "disconnectCancel" }
  | { type: "disconnectDone" }
  | { type: "disconnectFailed"; message: string }

export type ConnectorsEffect =
  | { type: "status.fetch" }
  | { type: "connect.begin"; attempt: number }
  | { type: "connect.complete"; attempt: number; url: string }
  | { type: "browser.open"; url: string }
  | { type: "connect.cancel" }
  | { type: "health.check"; attempt: number }
  | { type: "disconnect.run" }

export interface ConnectorsTransition {
  readonly state: ConnectorsState
  readonly effects: ConnectorsEffect[]
}

export const INITIAL_CONNECTORS_STATE: ConnectorsState = { status: "loading", attempt: 1 }

const connected = (status: ConnectorStatusView, attempt: number): ConnectorsState => ({
  status: "connected",
  attempt,
  account: status.account,
  connectedAt: status.connectedAt,
  health: "unknown",
  confirmDisconnect: false,
})

const fromStatus = (status: ConnectorStatusView, attempt: number): ConnectorsState => {
  switch (status.state) {
    case "connected":
      return connected(status, attempt)

    case "connecting":
      return { status: "connecting", attempt, redirect: { status: "idle" } }

    case "error":
      return { status: "disconnected", error: status.error ?? "error" }

    case "disconnected":
      return { status: "disconnected", error: status.error }
  }
}

export function transition(state: ConnectorsState, event: ConnectorsEvent): ConnectorsTransition {
  switch (event.type) {
    case "updated":
      return { state, effects: [{ type: "status.fetch" }] }

    case "loaded": {
      // A sign-in is already running in the daemon: status refreshes must not discard its local callback URL or form.
      if (
        state.status === "connecting" &&
        (event.status.state === "disconnected" || event.status.state === "connecting")
      )
        return { state, effects: [] }

      return { state: fromStatus(event.status, "attempt" in state ? state.attempt : 1), effects: [] }
    }

    case "loadFailed":
      return state.status === "loading" || state.status === "error"
        ? { state: { status: "error", message: event.message }, effects: [] }
        : { state, effects: [] }

    case "submit":
      return state.status === "disconnected" || state.status === "error"
        ? {
            state: { status: "connecting", attempt: event.attempt, redirect: { status: "idle" } },
            effects: [{ type: "connect.begin", attempt: event.attempt }],
          }
        : { state, effects: [] }

    case "started":
      return state.status === "connecting" && state.attempt === event.attempt
        ? {
            state: { status: "connecting", attempt: event.attempt, authUrl: event.authUrl, redirect: { status: "idle" } },
            effects: [{ type: "browser.open", url: event.authUrl }],
          }
        : { state, effects: [] }

    case "connectFailed":
      return state.status === "connecting" && state.attempt === event.attempt
        ? { state: { status: "disconnected", error: event.message }, effects: [] }
        : { state, effects: [] }

    case "redirectSubmit":
      return state.status === "connecting" &&
        state.attempt === event.attempt &&
        state.authUrl !== undefined &&
        event.url.length > 0 &&
        state.redirect.status !== "submitting"
        ? {
            state: { ...state, redirect: { status: "submitting" } },
            effects: [{ type: "connect.complete", attempt: event.attempt, url: event.url }],
          }
        : { state, effects: [] }

    case "redirectAccepted":
      return state.status === "connecting" &&
        state.attempt === event.attempt &&
        state.redirect.status === "submitting"
        ? { state: { ...state, redirect: { status: "accepted" } }, effects: [] }
        : { state, effects: [] }

    case "redirectFailed":
      return state.status === "connecting" &&
        state.attempt === event.attempt &&
        state.redirect.status === "submitting"
        ? { state: { ...state, redirect: { status: "error", message: event.message } }, effects: [] }
        : { state, effects: [] }

    case "cancel":
      return state.status === "connecting"
        ? { state: { status: "disconnected" }, effects: [{ type: "connect.cancel" }] }
        : { state, effects: [] }

    case "healthSubmit":
      return state.status === "connected"
        ? { state: { ...state, attempt: event.attempt, health: "checking", healthError: undefined }, effects: [{ type: "health.check", attempt: event.attempt }] }
        : { state, effects: [] }

    case "healthDone":
      return state.status === "connected" && state.attempt === event.attempt
        ? {
            state: {
              ...state,
              health: event.ok ? "ok" : "failed",
              healthError: event.ok ? undefined : (event.error ?? "failed"),
              account: event.account ?? state.account,
            },
            effects: [],
          }
        : { state, effects: [] }

    case "disconnectSubmit":
      return state.status === "connected" ? { state: { ...state, confirmDisconnect: true }, effects: [] } : { state, effects: [] }

    case "disconnectCancel":
      return state.status === "connected" ? { state: { ...state, confirmDisconnect: false }, effects: [] } : { state, effects: [] }

    case "disconnectDone":
      return state.status === "connected" ? { state: { status: "disconnected" }, effects: [] } : { state, effects: [] }

    case "disconnectFailed":
      return state.status === "connected"
        ? { state: { ...state, confirmDisconnect: false, health: "failed", healthError: event.message }, effects: [] }
        : { state, effects: [] }
  }
}

export interface ConnectorsView {
  readonly phase: ConnectorsState["status"]
  readonly canConnect: boolean
  readonly waiting: boolean
  readonly busy: boolean
}

export const selectConnectorsView = (state: ConnectorsState): ConnectorsView => ({
  phase: state.status,
  canConnect: state.status === "disconnected" || state.status === "error",
  waiting: state.status === "connecting",
  busy: state.status === "loading" || (state.status === "connected" && state.health === "checking"),
})
