import type { BotInfo, BotToolPreset } from "@opencode/client/promise"
import { BotAvatar } from "@opencode/ui/bot-avatar"
import {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_SILHOUETTES,
  formatBotAvatarSpec,
  randomBotAvatarSpec,
  type BotAvatarSpec,
} from "@opencode/ui/bot-avatar-spec"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { Switch } from "@opencode/ui/switch"
import { Textarea } from "@opencode/ui/textarea"
import { TextInput } from "@opencode/ui/text-input"
import { For, Show, createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { BotTarget } from "./source"

const PRESETS: BotToolPreset[] = ["standard", "reader", "custom"]

type TemplateID = "blank" | "chief" | "research" | "ops" | "writer" | "coder"

const TEMPLATES: TemplateID[] = ["blank", "chief", "research", "ops", "writer", "coder"]

export function BotWizard(props: {
  target: BotTarget
  onCreated: (bot: BotInfo) => void
}) {
  const language = useLanguage()
  const dialog = useDialog()

  const [state, setState] = createStore<{
    template: TemplateID
    name: string
    description: string
    persona: string
    toolPreset: BotToolPreset
    customTools: string
    depth: string
    primary: boolean
    avatar: BotAvatarSpec
    busy: boolean
    error: boolean
  }>({
    template: "blank",
    name: "",
    description: "",
    persona: "",
    toolPreset: "standard",
    customTools: "",
    depth: "0",
    primary: false,
    avatar: randomBotAvatarSpec(),
    busy: false,
    error: false,
  })

  const avatarValue = createMemo(() => formatBotAvatarSpec(state.avatar))
  const canCreate = createMemo(() => state.name.trim().length > 0 && !state.busy)

  const applyTemplate = (id: TemplateID) => {
    setState({
      template: id,
      name: id === "blank" ? "" : language.t(`bot.wizard.template.${id}`),
      description: id === "blank" ? "" : language.t(`bot.template.description.${id}`),
      persona: id === "blank" ? "" : language.t(`bot.template.persona.${id}`),
      toolPreset: id === "research" ? "reader" : "standard",
      customTools: "",
      depth: id === "chief" ? "2" : "0",
      primary: id === "chief",
    })
  }

  const create = async () => {
    if (!canCreate()) return
    setState("busy", true)
    setState("error", false)

    const tools = state.customTools
      .split(",")
      .map((tool) => tool.trim())
      .filter(Boolean)

    const depth = Number.parseInt(state.depth, 10)

    try {
      const bot = await props.target.ctx.sdk.api.experimental.bot.create({
        name: state.name.trim(),
        avatar: avatarValue(),
        description: state.description.trim() || undefined,
        persona: state.persona.trim() || undefined,
        toolPreset: state.toolPreset,
        tools: tools.length > 0 ? tools : undefined,
        delegationDepth: Number.isFinite(depth) && depth > 0 ? depth : undefined,
        primary: state.primary || undefined,
      })

      dialog.close()
      props.onCreated(bot)
    } catch {
      setState("busy", false)
      setState("error", true)
    }
  }

  const label = "block text-[12px] leading-[var(--line-height-compact)] font-medium tracking-[-0.04px] text-v2-text-text-muted"

  return (
    <Dialog fit size="large">
      <DialogHeader>
        <DialogTitleGroup title={language.t("bot.wizard.title")} description={language.t("bot.wizard.description")} />
      </DialogHeader>
      <DialogBody>
        <div data-scrollable class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class={label}>{language.t("bot.wizard.template")}</span>
          <For each={TEMPLATES}>
            {(id) => (
              <Button size="small" variant={state.template === id ? "neutral" : "ghost"} onClick={() => applyTemplate(id)}>
                {language.t(`bot.wizard.template.${id}`)}
              </Button>
            )}
          </For>
        </div>

        <div class="flex gap-3">
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <label class={label} for="bot-wizard-name">
              {language.t("bot.field.name")}
            </label>
            <TextInput
              id="bot-wizard-name"
              class="w-full"
              value={state.name}
              placeholder={language.t("bot.field.namePlaceholder")}
              onInput={(event) => setState("name", event.currentTarget.value)}
              autofocus
            />
          </div>
          <div class="flex w-28 shrink-0 flex-col gap-1.5">
            <label class={label} for="bot-wizard-depth">
              {language.t("bot.field.depth")}
            </label>
            <TextInput
              id="bot-wizard-depth"
              class="w-full"
              type="number"
              min={0}
              max={5}
              value={state.depth}
              onInput={(event) => setState("depth", event.currentTarget.value)}
            />
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <label class={label} for="bot-wizard-description">
            {language.t("bot.field.description")}
          </label>
          <TextInput
            id="bot-wizard-description"
            class="w-full"
            value={state.description}
            placeholder={language.t("bot.field.descriptionPlaceholder")}
            onInput={(event) => setState("description", event.currentTarget.value)}
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <label class={label} for="bot-wizard-persona">
            {language.t("bot.field.persona")}
          </label>
          <Textarea
            id="bot-wizard-persona"
            class="w-full"
            rows={3}
            value={state.persona}
            placeholder={language.t("bot.field.personaPlaceholder")}
            onInput={(event) => setState("persona", event.currentTarget.value)}
          />
        </div>

        <div class="flex items-start gap-4">
          <Show when={avatarValue()} keyed>
            {(avatar) => (
              <BotAvatar botID="bot_preview" avatar={avatar} name={state.name || undefined} class="size-14 shrink-0" />
            )}
          </Show>
          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class={label}>{language.t("bot.field.avatar")}</span>
              <Button size="small" variant="ghost" onClick={() => setState("avatar", randomBotAvatarSpec())}>
                <Icon name="brain" size="small" />
                {language.t("bot.action.shuffle")}
              </Button>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <span class={`${label} w-14 shrink-0`}>{language.t("bot.field.shape")}</span>
              <For each={BOT_AVATAR_SILHOUETTES}>
                {(silhouette) => (
                  <button
                    type="button"
                    class="rounded-[6px] p-0.5 hover:bg-v2-background-bg-layer-1"
                    classList={{
                      "bg-v2-background-bg-layer-1 ring-1 ring-v2-border-border-base": state.avatar.silhouette === silhouette,
                    }}
                    aria-label={language.t("bot.a11y.avatarShape", { silhouette })}
                    aria-pressed={state.avatar.silhouette === silhouette}
                    onClick={() => setState("avatar", { ...state.avatar, silhouette })}
                  >
                    <BotAvatar botID="bot_preview" avatar={formatBotAvatarSpec({ ...state.avatar, silhouette })} class="size-8" />
                  </button>
                )}
              </For>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <span class={`${label} w-14 shrink-0`}>{language.t("bot.field.colour")}</span>
              <For each={BOT_AVATAR_COLORS}>
                {(color) => (
                  <button
                    type="button"
                    class="rounded-full p-0.5 hover:bg-v2-background-bg-layer-1"
                    classList={{ "ring-1 ring-v2-border-border-base": state.avatar.color === color }}
                    aria-label={language.t("bot.a11y.avatarColour", { colour: color })}
                    aria-pressed={state.avatar.color === color}
                    onClick={() => setState("avatar", { ...state.avatar, color })}
                  >
                    <BotAvatar botID="bot_preview" avatar={formatBotAvatarSpec({ ...state.avatar, color })} class="size-7" />
                  </button>
                )}
              </For>
            </div>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <span class={label}>{language.t("bot.field.toolPreset")}</span>
          <div class="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={language.t("bot.field.toolPreset")}>
            <For each={PRESETS}>
              {(preset) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={state.toolPreset === preset}
                  class="flex flex-col items-start gap-1.5 rounded-[8px] border border-transparent px-2.5 py-2 text-start hover:bg-v2-background-bg-layer-1"
                  classList={{
                    "bg-v2-background-bg-layer-1 border-v2-border-border-base": state.toolPreset === preset,
                  }}
                  onClick={() => setState("toolPreset", preset)}
                >
                  <span
                    class="flex size-3.5 shrink-0 items-center justify-center rounded-full border border-v2-border-border-base"
                    aria-hidden="true"
                  >
                    <Show when={state.toolPreset === preset}>
                      <span class="size-1.5 rounded-full bg-v2-text-text-base" />
                    </Show>
                  </span>
                  <span class="flex min-w-0 flex-col">
                    <span class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
                      {language.t(`bot.preset.${preset}.label`)}
                    </span>
                    <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                      {language.t(`bot.preset.${preset}.description`)}
                    </span>
                  </span>
                </button>
              )}
            </For>
          </div>
          <Show when={state.toolPreset === "custom"}>
            <div class="flex flex-col gap-1.5">
              <label class={label} for="bot-wizard-tools">
                {language.t("bot.field.customTools")}
              </label>
              <TextInput
                id="bot-wizard-tools"
                class="w-full"
                value={state.customTools}
                placeholder={language.t("bot.field.customToolsPlaceholder")}
                onInput={(event) => setState("customTools", event.currentTarget.value)}
              />
            </div>
          </Show>
          <label class="flex items-center gap-2 text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
            <Switch
              checked={state.primary}
              onChange={(value) => setState("primary", value)}
              hideLabel
              aria-label={language.t("bot.field.primary")}
            />
            {language.t("bot.field.primary")}
          </label>
        </div>

        <Show when={state.error}>
          <p class="text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
            {language.t("bot.error.create")}
          </p>
        </Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={() => dialog.close()}>
          {language.t("bot.action.cancel")}
        </Button>
        <Button variant="neutral" disabled={!canCreate()} onClick={() => void create()}>
          <Show when={state.busy} fallback={language.t("bot.action.create")}>
            <Loader class="size-3" />
            {language.t("bot.action.creating")}
          </Show>
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
