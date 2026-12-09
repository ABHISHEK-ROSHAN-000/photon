import { Button } from "@opencode/ui/button"
import { Loader } from "@opencode/ui/loader"
import { TextInput } from "@opencode/ui/text-input"
import { Textarea } from "@opencode/ui/textarea"
import { Match, onCleanup, onMount, Show, Switch, untrack, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { writeClipboard } from "@opencode/session-ui/copy"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import {
  INITIAL_CONNECTORS_STATE,
  selectConnectorsView,
  transition,
  type ConnectorStatusView,
  type ConnectorsEffect,
  type ConnectorsState,
} from "./machine"
import "@/settings/settings.css"

const PROVIDER = "google" as const

const dateText = (value: number | undefined) =>
  value === undefined ? undefined : new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" })

const statusDot = (phase: string) => {
  switch (phase) {
    case "connected":
      return "bg-[#22c55e]"

    case "connecting":
      return "bg-[#f59e0b]"

    case "error":
      return "bg-[#ef4444]"

    default:
      return "bg-[#9ca3af]"
  }
}

export function SettingsConnectors(props: { headerAction?: JSX.Element }) {
  const language = useLanguage()
  const platform = usePlatform()
  const serverSdk = useServerSDK()
  const api = () => serverSdk.api.experimental.connector

  const [state, setState] = createStore<{
    view: ConnectorsState
    mode: "json" | "fields"
    clientJson: string
    clientID: string
    clientSecret: string
    redirectURL: string
    copiedURL: string | undefined
  }>({
    view: INITIAL_CONNECTORS_STATE,
    mode: "json",
    clientJson: "",
    clientID: "",
    clientSecret: "",
    redirectURL: "",
    copiedURL: undefined,
  })

  let copiedTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    if (copiedTimer) clearTimeout(copiedTimer)
  })

  let attempt = 1
  const nextAttempt = () => ++attempt

  const run = (effect: ConnectorsEffect) => {
    switch (effect.type) {
      case "status.fetch":
        void Promise.try(() => api().status({ provider: PROVIDER }))
          .then((status) => {
            const loaded: ConnectorStatusView = {
              state: status.state,
              account: status.account,
              error: status.error,
              connectedAt: status.connectedAt,
            }

            dispatch({ type: "loaded", status: loaded })
          })
          .catch((error) => dispatch({ type: "loadFailed", message: formatServerError(error, language.t) }))

        return
      case "connect.begin": {
        const form = untrack(() => ({ mode: state.mode, clientJson: state.clientJson, clientID: state.clientID, clientSecret: state.clientSecret }))

        const input =
          form.mode === "json"
            ? { clientJson: form.clientJson.trim() }
            : { clientID: form.clientID.trim(), clientSecret: form.clientSecret.trim() }

        void Promise.try(() => api().connect({ provider: PROVIDER, ...input }))
          .then((result) => dispatch({ type: "started", attempt: effect.attempt, authUrl: result.authUrl }))
          .catch((error) =>
            dispatch({ type: "connectFailed", attempt: effect.attempt, message: formatServerError(error, language.t) }),
          )

        return
      }

      case "connect.complete": {
        const input = {
          provider: PROVIDER,
          redirectURL: effect.url,
        }

        void Promise.try(() => api().connectRedirect(input))
          .then(() => {
            const snapshot = current()

            if (
              (snapshot.status !== "connecting" && snapshot.status !== "connected") ||
              snapshot.attempt !== effect.attempt
            )
              return
            setState("redirectURL", "")
            dispatch({ type: "redirectAccepted", attempt: effect.attempt })
          })
          .catch((error) =>
            dispatch({ type: "redirectFailed", attempt: effect.attempt, message: formatServerError(error, language.t) }),
          )

        return
      }

      case "browser.open":
        void Promise.resolve(platform.openExternal(effect.url)).catch(() => undefined)

        return

      case "connect.cancel":
        void Promise.try(() => api().cancel({ provider: PROVIDER })).catch(() => undefined)

        return
      case "health.check":
        void Promise.try(() => api().health({ provider: PROVIDER }))
          .then((health) =>
            dispatch({ type: "healthDone", attempt: effect.attempt, ok: health.ok, account: health.account, error: health.error }),
          )
          .catch((error) =>
            dispatch({
              type: "healthDone",
              attempt: effect.attempt,
              ok: false,
              error: formatServerError(error, language.t),
            }),
          )

        return
      case "disconnect.run":
        void Promise.try(() => api().disconnect({ provider: PROVIDER }))
          .then(() => dispatch({ type: "disconnectDone" }))
          .catch((error) =>
            dispatch({ type: "disconnectFailed", message: formatServerError(error, language.t) }),
          )

        return
    }
  }

  const dispatch = (event: Parameters<typeof transition>[1]) => {
    const result = transition(untrack(() => state.view), event)
    setState("view", result.state)
    result.effects.forEach(run)
  }

  onCleanup(
    serverSdk.event.on("connector.updated", () => {
      dispatch({ type: "updated" })
    }),
  )

  onMount(() => run({ type: "status.fetch" }))

  const view = () => selectConnectorsView(state.view)

  const current = () => state.view

  const errorMessage = () => {
    const snapshot = current()

    return snapshot.status === "error" ? snapshot.message : ""
  }

  const disconnectedError = () => {
    const snapshot = current()

    return snapshot.status === "disconnected" ? snapshot.error : undefined
  }

  const authUrl = () => {
    const snapshot = current()

    return snapshot.status === "connecting" ? snapshot.authUrl : undefined
  }

  const redirectError = () => {
    const snapshot = current()

    return snapshot.status === "connecting" && snapshot.redirect.status === "error" ? snapshot.redirect.message : undefined
  }

  const redirectBusy = () => {
    const snapshot = current()

    return snapshot.status === "connecting" &&
      (snapshot.redirect.status === "submitting" || snapshot.redirect.status === "accepted")
  }

  const connectedSince = () => {
    const snapshot = current()

    return snapshot.status === "connected" ? dateText(snapshot.connectedAt) : undefined
  }

  const health = () => {
    const snapshot = current()

    return snapshot.status === "connected" ? snapshot.health : undefined
  }

  const healthError = () => {
    const snapshot = current()

    return snapshot.status === "connected" ? snapshot.healthError : undefined
  }

  const confirmDisconnect = () => {
    const snapshot = current()

    return snapshot.status === "connected" && snapshot.confirmDisconnect
  }

  const canSubmit = () =>
    state.mode === "json" ? state.clientJson.trim().length > 0 : state.clientID.trim().length > 0 && state.clientSecret.trim().length > 0

  const statusText = () => {
    const snapshot = current()

    switch (snapshot.status) {
      case "loading":
        return language.t("settings.connectors.status.connecting")

      case "connecting":
        return language.t("settings.connectors.status.connecting")

      case "connected":
        return snapshot.account
          ? language.t("settings.connectors.status.connectedAccount", { account: snapshot.account })
          : language.t("settings.connectors.status.connected")

      case "disconnected":
        return language.t("settings.connectors.status.disconnected")

      case "error":
        return language.t("settings.connectors.status.error")
    }
  }

  const submit = () => {
    if (!canSubmit()) return
    dispatch({ type: "submit", attempt: nextAttempt() })
  }

  const copySignInLink = () => {
    const url = authUrl()

    if (!url) return

    // Plain-HTTP LAN origins have no navigator.clipboard; writeClipboard falls back to a selected textarea there.
    void Promise.try(() =>
      platform.writeClipboardText ? platform.writeClipboardText(url).then(() => true) : writeClipboard(url),
    ).then((written) => {
      if (!written) return

      setState("copiedURL", url)

      if (copiedTimer) clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => setState("copiedURL", undefined), 2_000)
    })
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.connectors.title")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.connectors.description")}</span>
          </div>
          {props.headerAction}
        </div>
      </div>

      <div class="settings-tab-body">
        <div class="settings-section">
          <SettingsList>
            <SettingsRow
              title={language.t("settings.connectors.google.title")}
              description={language.t("settings.connectors.google.description")}
            >
              <div class="flex items-center gap-2">
                <span class={`inline-block size-2 shrink-0 rounded-full ${statusDot(view().phase)}`} />
                <span class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">{statusText()}</span>
                <Show when={view().busy}>
                  <Loader />
                </Show>
              </div>
            </SettingsRow>

            <Switch>
              <Match when={current().status === "loading"}>
                <SettingsRow
                  title={language.t("settings.connectors.status.loading")}
                  description={language.t("settings.connectors.status.loadingDescription")}
                >
                  <Loader />
                </SettingsRow>
              </Match>

              <Match when={current().status === "error"}>
                <SettingsRow
                  title={language.t("settings.connectors.status.error")}
                  description={errorMessage()}
                >
                  <Button size="small" onClick={() => run({ type: "status.fetch" })}>
                    {language.t("settings.connectors.retry")}
                  </Button>
                </SettingsRow>
              </Match>

              <Match when={current().status === "connecting"}>
                <SettingsRow
                  title={language.t("settings.connectors.waiting.title")}
                  description={language.t("settings.connectors.waiting.description")}
                >
                  <div class="flex items-center gap-2">
                    <Show when={authUrl()}>
                      <Button size="small" variant="ghost" onClick={copySignInLink}>
                        {state.copiedURL === authUrl() ? language.t("settings.connectors.copied") : language.t("settings.connectors.copyLink")}
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        onClick={() => {
                          const url = authUrl()

                          if (url) void platform.openExternal(url)
                        }}
                      >
                        {language.t("settings.connectors.openBrowser")}
                      </Button>
                    </Show>
                    <Button size="small" variant="ghost" onClick={() => dispatch({ type: "cancel" })}>
                      {language.t("common.cancel")}
                    </Button>
                  </div>
                </SettingsRow>
                <SettingsRow
                  title={language.t("settings.connectors.redirect.title")}
                  description={language.t("settings.connectors.redirect.description")}
                >
                  <div class="flex w-full flex-col gap-2 sm:w-[360px]">
                    <TextInput
                      type="url"
                      dir="ltr"
                      disabled={redirectBusy()}
                      spellcheck={false}
                      autocorrect="off"
                      autocomplete="off"
                      autocapitalize="off"
                      value={state.redirectURL}
                      placeholder={language.t("settings.connectors.redirect.placeholder")}
                      aria-label={language.t("settings.connectors.redirect.title")}
                      onInput={(event) => setState("redirectURL", event.currentTarget.value)}
                    />
                    <Show when={redirectError()}>
                      {(error) => <span class="text-11-regular text-v2-text-text-muted">{error()}</span>}
                    </Show>
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={!state.redirectURL.trim() || redirectBusy()}
                      onClick={() => {
                        const snapshot = current()

                        if (snapshot.status !== "connecting") return
                        dispatch({ type: "redirectSubmit", attempt: snapshot.attempt, url: state.redirectURL.trim() })
                      }}
                    >
                      {language.t("settings.connectors.redirect.submit")}
                    </Button>
                  </div>
                </SettingsRow>
              </Match>

              <Match when={current().status === "connected"}>
                <SettingsRow
                  title={language.t("settings.connectors.access.title")}
                  description={language.t("settings.connectors.access.description")}
                >
                  <div class="flex flex-col items-end gap-1">
                    <Show when={connectedSince()}>
                      {(date) => (
                        <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                          {language.t("settings.connectors.connectedSince", { date: date() })}
                        </span>
                      )}
                    </Show>
                    <Show when={health() === "ok"}>
                      <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                        {language.t("settings.connectors.healthOk")}
                      </span>
                    </Show>
                    <Show when={health() === "failed"}>
                      <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                        {language.t("settings.connectors.healthFailed")}
                        {healthError() ? ` — ${healthError()}` : ""}
                      </span>
                    </Show>
                  </div>
                </SettingsRow>
                <SettingsRow
                  title={language.t("settings.connectors.actions.title")}
                  description={language.t("settings.connectors.actions.description")}
                >
                  <div class="flex items-center gap-2">
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={view().busy}
                      onClick={() => dispatch({ type: "healthSubmit", attempt: nextAttempt() })}
                    >
                      {language.t("settings.connectors.check")}
                    </Button>
                    <Show
                      when={!confirmDisconnect()}
                      fallback={
                        <div class="flex items-center gap-2">
                          <Button size="small" variant="danger" onClick={() => run({ type: "disconnect.run" })}>
                            {language.t("settings.connectors.disconnectConfirm.action")}
                          </Button>
                          <Button size="small" variant="ghost" onClick={() => dispatch({ type: "disconnectCancel" })}>
                            {language.t("common.cancel")}
                          </Button>
                        </div>
                      }
                    >
                      <Button size="small" variant="danger" disabled={view().busy} onClick={() => dispatch({ type: "disconnectSubmit" })}>
                        {language.t("settings.connectors.disconnect")}
                      </Button>
                    </Show>
                  </div>
                </SettingsRow>
                <Show when={confirmDisconnect()}>
                  <SettingsRow
                    title={language.t("settings.connectors.disconnectConfirm.title")}
                    description={language.t("settings.connectors.disconnectConfirm.description")}
                  >
                    <span />
                  </SettingsRow>
                </Show>
              </Match>

              <Match when={current().status === "disconnected"}>
                <Show when={disconnectedError()}>
                  <SettingsRow title={language.t("settings.connectors.status.error")} description={disconnectedError() ?? ""}>
                    <span />
                  </SettingsRow>
                </Show>
                <Switch>
                  <Match when={state.mode === "json"}>
                    <SettingsRow
                      title={language.t("settings.connectors.clientJson.title")}
                      description={language.t("settings.connectors.clientJson.description")}
                    >
                      <div class="flex w-full flex-col gap-2 sm:w-[360px]">
                        <Textarea
                          rows={4}
                          spellcheck={false}
                          placeholder={language.t("settings.connectors.clientJson.placeholder")}
                          value={state.clientJson}
                          aria-label={language.t("settings.connectors.clientJson.title")}
                          onInput={(event) => setState("clientJson", event.currentTarget.value)}
                        />
                        <Button size="small" variant="ghost" onClick={() => setState("mode", "fields")}>
                          {language.t("settings.connectors.useFields")}
                        </Button>
                      </div>
                    </SettingsRow>
                  </Match>
                  <Match when={state.mode === "fields"}>
                    <SettingsRow
                      title={language.t("settings.connectors.clientID.title")}
                      description={language.t("settings.connectors.clientID.description")}
                    >
                      <div class="w-full sm:w-[320px]">
                        <TextInput
                          type="text"
                          spellcheck={false}
                          autocorrect="off"
                          autocomplete="off"
                          autocapitalize="off"
                          value={state.clientID}
                          aria-label={language.t("settings.connectors.clientID.title")}
                          onInput={(event) => setState("clientID", event.currentTarget.value)}
                        />
                      </div>
                    </SettingsRow>
                    <SettingsRow
                      title={language.t("settings.connectors.clientSecret.title")}
                      description={language.t("settings.connectors.clientSecret.description")}
                    >
                      <div class="flex w-full flex-col gap-2 sm:w-[320px]">
                        <TextInput
                          type="password"
                          spellcheck={false}
                          autocorrect="off"
                          autocomplete="off"
                          autocapitalize="off"
                          value={state.clientSecret}
                          aria-label={language.t("settings.connectors.clientSecret.title")}
                          onInput={(event) => setState("clientSecret", event.currentTarget.value)}
                        />
                        <Button size="small" variant="ghost" onClick={() => setState("mode", "json")}>
                          {language.t("settings.connectors.useJson")}
                        </Button>
                      </div>
                    </SettingsRow>
                  </Match>
                </Switch>
                <SettingsRow
                  title={language.t("settings.connectors.connect.title")}
                  description={language.t("settings.connectors.unverified")}
                >
                  <Button size="small" disabled={!canSubmit()} onClick={submit}>
                    {language.t("settings.connectors.connect")}
                  </Button>
                </SettingsRow>
              </Match>
            </Switch>

            <SettingsRow
              title={language.t("settings.connectors.notes.title")}
              description={language.t("settings.connectors.testingExpiry")}
            >
              <span />
            </SettingsRow>
            <SettingsRow
              title={language.t("settings.connectors.notes.vaultTitle")}
              description={language.t("settings.connectors.vaultNote")}
            >
              <span />
            </SettingsRow>
          </SettingsList>
        </div>
      </div>
    </>
  )
}
