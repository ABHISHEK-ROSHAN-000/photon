import { BotAvatar } from "@opencode/ui/bot-avatar"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Menu } from "@opencode/ui/menu"
import { TextInput } from "@opencode/ui/text-input"
import { useNavigate } from "@solidjs/router"
import { For, Show, createMemo, startTransition } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { relativeTime } from "@/automations/format"
import { useCommand } from "@/shell/commands/command"
import { useLayout } from "@/shell/state/layout"
import { useTabs } from "@/shell/tabs/tabs"
import { useSettingsDialog } from "@/settings/command"
import { BotDetails } from "./details"
import { botPreview, filterBots, sortBots } from "./format"
import { useBotSource, type BotEntry } from "./source"
import { BotWizard } from "./wizard"

export function BotRoster() {
  const language = useLanguage()
  const source = useBotSource()
  const tabs = useTabs()
  const layout = useLayout()
  const dialog = useDialog()
  const navigate = useNavigate()
  const command = useCommand()
  const openConnectors = useSettingsDialog("connectors")

  const [state, setState] = createStore({ query: "" })

  const visible = createMemo(() => filterBots(sortBots(source.entries()), state.query))

  const selectedKey = createMemo(() => {
    const route = layout.route()

    if (route.type !== "session") return undefined

    return source.entries().find((entry) => entry.server === route.server && entry.bot.sessionID === route.sessionId)?.key
  })

  const open = (entry: BotEntry) => {
    void startTransition(() => {
      tabs.select({ type: "session", server: entry.server, sessionId: entry.bot.sessionID })
    })
  }

  const openWizard = () => {
    const target = source.targets()[0]

    if (!target) return
    void dialog.show(() => (
      <BotWizard
        target={target}
        onCreated={(bot) => {
          source.refresh(target.server)
          void startTransition(() => {
            tabs.select({ type: "session", server: target.server, sessionId: bot.sessionID })
          })
        }}
      />
    ))
  }

  const openDetails = (entry: BotEntry, trigger?: HTMLButtonElement) => {
    if (trigger) {
      const active = document.activeElement
      trigger.focus({
        preventScroll: true,
        focusVisible: active instanceof HTMLElement && active.matches(":focus-visible"),
      })
    }

    void dialog.show(() => (
      <BotDetails
        entry={entry}
        siblings={source.entries().filter((item) => item.server === entry.server && item.key !== entry.key)}
        onAction={() => source.refresh(entry.server)}
        onOpenSession={(sessionID) => {
          dialog.close()
          void startTransition(() => tabs.select({ type: "session", server: entry.server, sessionId: sessionID }))
        }}
      />
    ))
  }

  const pauseAll = async () => {
    const actives = source.entries().filter((entry) => entry.bot.status !== "paused")
    await Promise.allSettled(
      actives.map((entry) =>
        entry.ctx.sdk.api.experimental.bot.update({ botID: entry.bot.id, status: "paused" }),
      ),
    )
    source.refresh()
  }

  command.register("bots", () => [
    {
      id: "bot.new",
      title: language.t("bot.newBot"),
      category: language.t("command.category.bot"),
      keybind: "mod+n",
      disabled: source.targets().length === 0,
      onSelect: openWizard,
    },
    {
      id: "bot.pauseAll",
      title: language.t("bot.pauseAll"),
      category: language.t("command.category.bot"),
      disabled: source.entries().length === 0,
      onSelect: () => void pauseAll(),
    },
    {
      id: "bot.connectGoogle",
      title: language.t("bot.connectGoogle"),
      category: language.t("command.category.bot"),
      disabled: source.targets().length === 0,
      onSelect: openConnectors,
    },
  ])

  const route = createMemo(() => layout.route())

  return (
    <div data-slot="bot-roster" class="flex min-h-0 flex-1 flex-col" aria-label={language.t("bot.a11y.roster")}>
      <div class="flex w-full shrink-0 items-center gap-2 px-1 pb-2">
        <TextInput
          type="search"
          class="min-w-0 flex-1"
          value={state.query}
          onInput={(event) => setState("query", event.currentTarget.value)}
          placeholder={language.t("bot.search")}
          aria-label={language.t("bot.search")}
          leadingIcon={<Icon name="magnifying-glass" />}
          showClearButton={!!state.query}
          clearIcon="close"
          onClearClick={() => setState("query", "")}
          spellcheck={false}
          autocomplete="off"
        />
        <IconButton
          variant="ghost-muted"
          size="large"
          icon={<Icon name="plus" />}
          aria-label={language.t("bot.a11y.newBot")}
          title={language.t("bot.newBot")}
          onClick={openWizard}
        />
      </div>

      <div data-scrollable class="min-h-0 flex-1 overflow-y-auto">
        <Show
          when={visible().length > 0}
          fallback={
            <div class="flex flex-col items-center gap-2 px-3 py-8 text-center">
              <Show when={source.loading()} fallback={<span class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-muted">{language.t(state.query ? "bot.empty.search" : "bot.empty.title")}</span>}>
                <Loader />
              </Show>
              <Show when={source.failed() && !source.loading()}>
                <span class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-muted">{language.t("bot.failed")}</span>
              </Show>
            </div>
          }
        >
          <div class="flex flex-col gap-1 px-1" role="list">
            <For each={visible()}>
              {(entry) => {
                const selected = createMemo(() => selectedKey() === entry.key)
                const preview = createMemo(() => botPreview(entry))
                let detailsTrigger: HTMLButtonElement | undefined

                return (
                  <div
                    class="group relative flex items-center gap-2.5 rounded-[10px] px-2 py-2 hover:bg-v2-background-bg-layer-1"
                    classList={{ "bg-v2-background-bg-layer-1": selected() }}
                    role="listitem"
                  >
                    <button
                      type="button"
                      class="flex min-w-0 flex-1 items-center gap-2.5 text-start"
                      aria-current={selected() ? "true" : undefined}
                      onClick={() => open(entry)}
                    >
                      <span class="relative shrink-0">
                        <BotAvatar botID={entry.bot.id} avatar={entry.bot.avatar} name={entry.bot.name} class="size-10" />
                        <Show when={entry.bot.running && !selected()}>
                          <span class="absolute -end-0.5 -bottom-0.5 size-2.5 rounded-full bg-[#3b82f6] ring-2 ring-v2-background-bg-base" />
                        </Show>
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span class="flex items-center gap-1.5">
                          <span class="min-w-0 truncate text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
                            {entry.bot.name}
                          </span>
                          <Show when={entry.bot.primary}>
                            <span class="shrink-0 text-v2-icon-icon-muted">
                              <Icon name="check" size="small" />
                            </span>
                          </Show>
                          <span class="ms-auto shrink-0 text-[11px] leading-[var(--line-height-compact)] text-v2-text-text-faint">
                            <Show when={entry.bot.lastActivityAt}>{(at) => relativeTime(at(), language)}</Show>
                          </span>
                        </span>
                        <span class="truncate text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                          {preview() ?? language.t(`bot.status.${entry.bot.status}`)}
                        </span>
                      </span>
                    </button>
                    <Menu modal={false} gutter={4} placement="bottom-end">
                      <Menu.Trigger
                        as={IconButton}
                        variant="ghost-muted"
                        size="small"
                        aria-label={language.t("bot.action.details")}
                        icon={<Icon name="outline-dots" />}
                        ref={(element) => (detailsTrigger = element)}
                        class="shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[expanded]:opacity-100"
                      />
                      <Menu.Portal>
                        <Menu.Content class="w-52">
                          <Menu.Item onSelect={() => open(entry)}>{language.t("bot.action.open")}</Menu.Item>
                          <Menu.Item onSelect={() => openDetails(entry, detailsTrigger)}>{language.t("bot.action.details")}</Menu.Item>
                          <Show when={entry.bot.running}>
                            <Menu.Item
                              onSelect={() => {
                                void entry.ctx.sdk.api.experimental.bot
                                  .interrupt({ botID: entry.bot.id })
                                  .then(() => source.refresh(entry.server))
                              }}
                            >
                              {language.t("bot.action.interrupt")}
                            </Menu.Item>
                          </Show>
                          <Menu.Item
                            onSelect={() => {
                              void entry.ctx.sdk.api.experimental.bot
                                .update({ botID: entry.bot.id, status: entry.bot.status === "paused" ? "active" : "paused" })
                                .then(() => source.refresh(entry.server))
                            }}
                          >
                            {language.t(entry.bot.status === "paused" ? "bot.action.resume" : "bot.action.pause")}
                          </Menu.Item>
                          <Show when={!entry.bot.primary}>
                            <Menu.Item
                              onSelect={() => {
                                void entry.ctx.sdk.api.experimental.bot
                                  .setPrimary({ botID: entry.bot.id })
                                  .then(() => source.refresh(entry.server))
                              }}
                            >
                              {language.t("bot.action.setPrimary")}
                            </Menu.Item>
                          </Show>
                          <Menu.Item onSelect={() => openDetails(entry, detailsTrigger)}>{language.t("bot.action.reset")}</Menu.Item>
                        </Menu.Content>
                      </Menu.Portal>
                    </Menu>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </div>

      <div class="flex w-full shrink-0 flex-col gap-1 px-1 pt-2">
        <button
          type="button"
          class="flex h-8 items-center gap-2.5 rounded-[8px] px-2 text-start text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-muted hover:bg-v2-background-bg-layer-1 hover:text-v2-text-text-base"
          classList={{ "bg-v2-background-bg-layer-1 text-v2-text-text-base": route().type === "automations" }}
          onClick={() => navigate("/automations")}
        >
          <Icon name="clock" />
          {language.t("automations.title")}
        </button>
        <button
          type="button"
          class="flex h-8 items-center gap-2.5 rounded-[8px] px-2 text-start text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-muted hover:bg-v2-background-bg-layer-1 hover:text-v2-text-text-base"
          classList={{ "bg-v2-background-bg-layer-1 text-v2-text-text-base": route().type === "settings" }}
          onClick={() => navigate("/settings")}
        >
          <Icon name="settings-gear" />
          {language.t("sidebar.settings")}
        </button>
      </div>
    </div>
  )
}
