import type { SessionInfo } from "@opencode/client/promise"
import { BotAvatar } from "@opencode/ui/bot-avatar"
import { randomBotAvatarSpec, formatBotAvatarSpec } from "@opencode/ui/bot-avatar-spec"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { Textarea } from "@opencode/ui/textarea"
import { TextInput } from "@opencode/ui/text-input"
import { For, Show, createMemo, createResource } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { relativeTime } from "@/automations/format"
import type { BotEntry } from "./source"

type Tab = "overview" | "history" | "access"

const READER_TOOLS = ["read", "glob", "grep", "webfetch", "websearch"]

export function BotDetails(props: { entry: BotEntry; siblings: BotEntry[]; onAction: () => void }) {
  const language = useLanguage()
  const dialog = useDialog()
  const bot = () => props.entry.bot
  const api = () => props.entry.ctx.sdk.api.experimental.bot

  const [state, setState] = createStore<{
    tab: Tab
    name: string
    description: string
    persona: string
    busy: boolean
    error: boolean
    confirm: "reset" | "delete" | undefined
    replacement: string
  }>({
    tab: "overview",
    name: bot().name,
    description: bot().description ?? "",
    persona: bot().persona ?? "",
    busy: false,
    error: false,
    confirm: undefined,
    replacement: "",
  })

  const [history] = createResource(
    () => state.tab === "history",
    async () => {
      const rows: SessionInfo[] = await api().history({ botID: bot().id })

      return rows
    },
  )

  const effectiveTools = createMemo(() => {
    if (bot().toolPreset === "reader") return READER_TOOLS

    if (bot().tools.length > 0) return [...bot().tools]

    return []
  })

  const run = async <T,>(action: () => Promise<T>) => {
    setState("busy", true)
    setState("error", false)

    try {
      await action()
      setState("confirm", undefined)
      props.onAction()
    } catch {
      setState("error", true)
    } finally {
      setState("busy", false)
    }
  }

  const save = () =>
    void run(() =>
      api().update({
        botID: bot().id,
        name: state.name.trim() || bot().name,
        description: state.description.trim() || undefined,
        persona: state.persona.trim() || undefined,
      }),
    )

  const label = "block text-[12px] leading-[var(--line-height-compact)] font-medium tracking-[-0.04px] text-v2-text-text-muted"

  const tabButton = (tab: Tab, key: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={state.tab === tab}
      class="rounded-[8px] px-2.5 py-1.5 text-[13px] leading-[var(--line-height-compact)] font-medium"
      classList={{
        "bg-v2-background-bg-layer-1 text-v2-text-text-base": state.tab === tab,
        "text-v2-text-text-muted hover:text-v2-text-text-base": state.tab !== tab,
      }}
      onClick={() => setState("tab", tab)}
    >
      {language.t(key)}
    </button>
  )

  return (
    <Dialog fit size="large">
      <DialogHeader>
        <DialogTitleGroup title={bot().name} description={bot().description} />
      </DialogHeader>
      <DialogBody>
        <div data-scrollable class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-2">
        <div class="flex items-center gap-3">
          <BotAvatar botID={bot().id} avatar={bot().avatar} name={bot().name} class="size-12 shrink-0" />
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
              {language.t(`bot.status.${bot().status}`)}
              <Show when={bot().running}> · {language.t("bot.status.running")}</Show>
            </span>
            <Show when={bot().primary}>
              <span class="flex items-center gap-1 text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                <span class="text-v2-icon-icon-muted">
                  <Icon name="check" size="small" />
                </span>
                {language.t("bot.primary")}
              </span>
            </Show>
          </div>
        </div>

        <div class="flex gap-1" role="tablist" aria-label={language.t("bot.details.overview")}>
          {tabButton("overview", "bot.details.overview")}
          {tabButton("history", "bot.details.history")}
          {tabButton("access", "bot.details.access")}
        </div>

        <Show when={state.tab === "overview"}>
          <div class="flex flex-col gap-3">
            <div class="flex flex-col gap-1.5">
              <label class={label} for="bot-details-name">
                {language.t("bot.field.name")}
              </label>
              <TextInput
                id="bot-details-name"
                class="w-full"
                value={state.name}
                onInput={(event) => setState("name", event.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <label class={label} for="bot-details-description">
                {language.t("bot.field.description")}
              </label>
              <TextInput
                id="bot-details-description"
                class="w-full"
                value={state.description}
                onInput={(event) => setState("description", event.currentTarget.value)}
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <label class={label} for="bot-details-persona">
                {language.t("bot.field.persona")}
              </label>
              <Textarea
                id="bot-details-persona"
                class="w-full"
                rows={3}
                value={state.persona}
                onInput={(event) => setState("persona", event.currentTarget.value)}
              />
            </div>

            <div class="flex flex-wrap items-center gap-1.5 border-t border-v2-border-border-base pt-3">
              <Button
                size="small"
                variant="ghost"
                disabled={state.busy}
                onClick={() =>
                  void run(() => api().update({ botID: bot().id, avatar: formatBotAvatarSpec(randomBotAvatarSpec()) }))
                }
              >
                {language.t("bot.action.shuffle")}
              </Button>
              <Show when={bot().running}>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={state.busy}
                  onClick={() => void run(() => api().interrupt({ botID: bot().id }))}
                >
                  {language.t("bot.action.interrupt")}
                </Button>
              </Show>
              <Button
                size="small"
                variant="ghost"
                disabled={state.busy}
                onClick={() =>
                  void run(() => api().update({ botID: bot().id, status: bot().status === "paused" ? "active" : "paused" }))
                }
              >
                {language.t(bot().status === "paused" ? "bot.action.resume" : "bot.action.pause")}
              </Button>
              <Show when={!bot().primary}>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={state.busy}
                  onClick={() => void run(() => api().setPrimary({ botID: bot().id }))}
                >
                  {language.t("bot.action.setPrimary")}
                </Button>
              </Show>
              <Button size="small" variant="ghost" disabled={state.busy} onClick={() => setState("confirm", "reset")}>
                {language.t("bot.action.reset")}
              </Button>
            </div>

            <Show when={state.confirm === "reset"}>
              <div class="flex items-center justify-between gap-3 rounded-[8px] bg-v2-background-bg-layer-1 px-3 py-2">
                <span class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                  {language.t("bot.action.resetConfirm")}
                </span>
                <span class="flex shrink-0 gap-1.5">
                  <Button size="small" variant="ghost" disabled={state.busy} onClick={() => setState("confirm", undefined)}>
                    {language.t("bot.action.cancel")}
                  </Button>
                  <Button
                    size="small"
                    variant="neutral"
                    disabled={state.busy}
                    onClick={() => void run(() => api().reset({ botID: bot().id }))}
                  >
                    {language.t("bot.action.reset")}
                  </Button>
                </span>
              </div>
            </Show>

            <dl class="grid grid-cols-[110px_minmax(0,1fr)] gap-y-1.5 text-[12px] leading-[var(--line-height-compact)]">
              <dt class="text-v2-text-text-muted">{language.t("bot.details.created")}</dt>
              <dd class="text-v2-text-text-base">{relativeTime(bot().time.created, language)}</dd>
              <dt class="text-v2-text-text-muted">{language.t("bot.details.updated")}</dt>
              <dd class="text-v2-text-text-base">{relativeTime(bot().time.updated, language)}</dd>
              <dt class="text-v2-text-text-muted">{language.t("bot.details.workspace")}</dt>
              <dd class="min-w-0 break-all font-mono text-[11.5px] text-v2-text-text-base">{bot().workspace}</dd>
            </dl>

            <div class="flex flex-col gap-2 rounded-[8px] border border-v2-border-border-base px-3 py-3">
              <span class={label}>{language.t("bot.details.dangerZone")}</span>
              <Show
                when={state.confirm === "delete"}
                fallback={
                  <div class="flex items-center justify-between gap-3">
                    <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                      {language.t("bot.action.deleteDescription")}
                    </span>
                    <Button size="small" variant="danger" disabled={state.busy} onClick={() => setState("confirm", "delete")}>
                      {language.t("bot.action.delete")}
                    </Button>
                  </div>
                }
              >
                <div class="flex flex-col gap-2">
                  <span class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                    {language.t("bot.action.deleteConfirm")}
                  </span>
                  <Show when={bot().primary && props.siblings.length > 0}>
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class={label}>{language.t("bot.action.deleteReplacement")}</span>
                      <For each={props.siblings}>
                        {(sibling) => (
                          <Button
                            size="small"
                            variant={state.replacement === sibling.bot.id ? "neutral" : "ghost"}
                            onClick={() => setState("replacement", sibling.bot.id)}
                          >
                            {sibling.bot.name}
                          </Button>
                        )}
                      </For>
                    </div>
                  </Show>
                  <span class="flex items-center justify-end gap-1.5">
                    <Button size="small" variant="ghost" disabled={state.busy} onClick={() => setState("confirm", undefined)}>
                      {language.t("bot.action.cancel")}
                    </Button>
                    <Button
                      size="small"
                      variant="danger"
                      disabled={state.busy || (bot().primary && props.siblings.length > 0 && !state.replacement)}
                      onClick={() => void run(() => api().remove({ botID: bot().id, replacementID: state.replacement || undefined }))}
                    >
                      {language.t("bot.action.delete")}
                    </Button>
                  </span>
                </div>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={state.tab === "history"}>
          <div class="flex flex-col gap-2">
            <p class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
              {language.t("bot.details.historyNote")}
            </p>
            <Show
              when={!history.loading && (history() ?? []).length > 0}
              fallback={
                <Show when={history.loading} fallback={<p class="text-[13px] text-v2-text-text-muted">{language.t("bot.details.historyEmpty")}</p>}>
                  <Loader />
                </Show>
              }
            >
              <For each={history() ?? []}>
                {(session) => (
                  <div class="flex items-center justify-between gap-3 rounded-[8px] bg-v2-background-bg-layer-1 px-3 py-2">
                    <span class="min-w-0 truncate text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                      {session.title || language.t("bot.history.title")}
                    </span>
                    <span class="shrink-0 text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                      {session.time.archived
                        ? language.t("bot.details.archivedAt", {
                            date: new Date(session.time.archived).toLocaleDateString(language.intl()),
                          })
                        : relativeTime(session.time.updated, language)}
                    </span>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </Show>

        <Show when={state.tab === "access"}>
          <div class="flex flex-col gap-3">
            <div class="flex flex-col gap-1">
              <span class={label}>{language.t("bot.details.toolPreset")}</span>
              <span class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                {language.t(`bot.preset.${bot().toolPreset}.label`)} — {language.t(`bot.preset.${bot().toolPreset}.description`)}
              </span>
            </div>
            <Show when={effectiveTools().length > 0}>
              <div class="flex flex-col gap-1">
                <span class={label}>{language.t("bot.details.tools")}</span>
                <div class="flex flex-wrap gap-1">
                  <For each={effectiveTools()}>
                    {(tool) => (
                      <code class="rounded-[4px] border-[0.5px] border-v2-border-border-base bg-v2-background-bg-layer-01 px-1 py-px font-mono text-[11.5px] text-v2-text-text-base">
                        {tool}
                      </code>
                    )}
                  </For>
                </div>
              </div>
            </Show>
            <div class="flex flex-col gap-1">
              <span class={label}>{language.t("bot.details.permissions")}</span>
              <Show
                when={bot().permissions.length > 0}
                fallback={<p class="text-[13px] text-v2-text-text-muted">{language.t("bot.details.noPermissions")}</p>}
              >
                <div class="flex flex-col gap-1">
                  <For each={bot().permissions}>
                    {(rule) => (
                      <div class="font-mono text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                        {rule.effect} {rule.action} {rule.resource}
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={state.error}>
          <p class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
            {language.t("bot.error.action")}
          </p>
        </Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={() => dialog.close()}>
          {language.t("bot.action.cancel")}
        </Button>
        <Button variant="neutral" disabled={state.busy || state.name.trim().length === 0} onClick={save}>
          <Show when={state.busy} fallback={language.t("bot.action.save")}>
            <Loader class="size-3" />
            {language.t("bot.action.saving")}
          </Show>
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
