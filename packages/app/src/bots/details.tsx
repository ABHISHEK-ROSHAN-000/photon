import type { SessionInfo } from "@opencode/client/promise"
import { BotAvatar } from "@opencode/ui/bot-avatar"
import { formatBloubAvatarConfig, resolveBloubAvatarConfig } from "@opencode/ui/bot-avatar-spec"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { Loader } from "@opencode/ui/loader"
import { Select } from "@opencode/ui/select"
import { Textarea } from "@opencode/ui/textarea"
import { TextInput } from "@opencode/ui/text-input"
import { For, Show, createMemo, createResource } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { parseScheduleText } from "@opencode/schema/automation"
import { relativeTime, triggerLabel, triggerWords } from "@/automations/format"
import { BotAvatarEditor } from "./avatar-editor"
import type { BotEntry } from "./source"

type Tab = "overview" | "routines" | "delegations" | "memory" | "history" | "access"

type MemoryScope = "global_profile" | "bot_profile" | "global_shared" | "bot_memory"

type MemoryOperation =
  | { action: "add"; text: string }
  | { action: "patch"; oldText: string; content: string }
  | { action: "remove"; oldText: string }

const READER_TOOLS = [
  "read",
  "glob",
  "grep",
  "webfetch",
  "websearch",
  "gmail_search",
  "gmail_read",
  "calendar_list",
  "calendar_events",
  "drive_search",
  "drive_read",
]

export function BotDetails(props: {
  entry: BotEntry
  siblings: BotEntry[]
  onAction: () => void
  onOpenSession: (sessionID: string) => void
  initialTab?: Tab
  initialConfirm?: "reset"
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const bot = () => props.entry.bot
  const api = () => props.entry.ctx.sdk.api.experimental.bot

  const [state, setState] = createStore<{
    tab: Tab
    name: string
    description: string
    persona: string
    avatar: string
    busy: boolean
    error: boolean
    confirm: "reset" | "delete" | undefined
    replacement: string
    routineName: string
    routinePrompt: string
    routineSchedule: string
    routineWhenBusy: "skip" | "deliver"
    routineReport: "message" | "silent"
    routineRepeat: string
    routineMaxSteps: string
    routineMaxDuration: string
    editingRoutine: string
    expandedRoutine: string
    confirmRoutine: string
    webhook: { readonly id: string; readonly secret: string } | undefined
    memoryScope: MemoryScope
    memoryText: string
    memoryQuery: string
    editMemoryScope: string
    editMemoryOriginal: string
    editMemoryText: string
    confirmMemory: string
  }>({
    tab: props.initialTab ?? "overview",
    name: bot().name,
    description: bot().description ?? "",
    persona: bot().persona ?? "",
    avatar: formatBloubAvatarConfig(resolveBloubAvatarConfig(bot().id, bot().avatar)),
    busy: false,
    error: false,
    confirm: props.initialConfirm,
    replacement: "",
    routineName: "",
    routinePrompt: "",
    routineSchedule: "",
    routineWhenBusy: "skip",
    routineReport: "message",
    routineRepeat: "",
    routineMaxSteps: "",
    routineMaxDuration: "",
    editingRoutine: "",
    expandedRoutine: "",
    confirmRoutine: "",
    webhook: undefined,
    memoryScope: "bot_memory",
    memoryText: "",
    memoryQuery: "",
    editMemoryScope: "",
    editMemoryOriginal: "",
    editMemoryText: "",
    confirmMemory: "",
  })

  const [history] = createResource(
    () => state.tab === "history",
    async () => {
      const rows: SessionInfo[] = await api().history({ botID: bot().id })

      return rows
    },
  )

  const [delegations] = createResource(
    () => state.tab === "delegations",
    async () => api().delegations({ botID: bot().id }),
  )

  const botName = (id: string) => {
    if (id === bot().id) return bot().name

    return props.siblings.find((entry) => entry.bot.id === id)?.bot.name ?? id
  }

  const automationApi = () => props.entry.ctx.sdk.api.experimental.automation

  const [routines, routinesActions] = createResource(
    () => state.tab === "routines",
    async () => automationApi().list({ botID: bot().id }),
  )

  const [routineRuns] = createResource(
    () => (state.tab === "routines" ? state.expandedRoutine : ""),
    async (id) => (id ? automationApi().runs({ automationID: id }) : []),
  )

  const memoryApi = () => props.entry.ctx.sdk.api.experimental.memory

  const [memoryFiles, memoryActions] = createResource(
    () => state.tab === "memory",
    async () => memoryApi().list({ botID: bot().id }),
  )

  const memoryScopeOptions: { value: MemoryScope; label: string }[] = [
    { value: "bot_memory", label: language.t("bot.memory.scope.bot_memory") },
    { value: "bot_profile", label: language.t("bot.memory.scope.bot_profile") },
    { value: "global_shared", label: language.t("bot.memory.scope.global_shared") },
    { value: "global_profile", label: language.t("bot.memory.scope.global_profile") },
  ]

  const applyMemory = (scope: string, operations: MemoryOperation[]) =>
    // SAFETY: scopes come from the memory list API or the scope select — both closed sets of the four scopes.
    memoryApi().apply({
      scope: scope as MemoryScope,
      botID: scope.startsWith("bot_") ? bot().id : undefined,
      operations,
    })

  const routineTrigger = () => {
    const parsed = parseScheduleText(state.routineSchedule, Date.now())

    return parsed && parsed.type !== "event" ? parsed : undefined
  }

  const optionalPositiveInt = (value: string) => {
    if (!value.trim()) return undefined
    const parsed = Number.parseInt(value, 10)

    return Number.isFinite(parsed) && parsed >= 1 ? parsed : undefined
  }

  const routineLimits = () => {
    const maxSteps = optionalPositiveInt(state.routineMaxSteps)
    const minutes = optionalPositiveInt(state.routineMaxDuration)

    return { maxSteps, maxDurationMs: minutes === undefined ? undefined : minutes * 60_000 }
  }

  const resetRoutineForm = () => {
    setState("routineName", "")
    setState("routinePrompt", "")
    setState("routineSchedule", "")
    setState("routineRepeat", "")
    setState("routineMaxSteps", "")
    setState("routineMaxDuration", "")
    setState("routineWhenBusy", "skip")
    setState("routineReport", "message")
    setState("editingRoutine", "")
  }

  const submitRoutine = () => {
    const trigger = routineTrigger()

    if (!trigger || !state.routineName.trim() || !state.routinePrompt.trim()) return
    void run(async () => {
      if (state.editingRoutine) {
        await automationApi().update({
          automationID: state.editingRoutine,
          name: state.routineName.trim(),
          prompt: state.routinePrompt.trim(),
          trigger,
          whenBusy: state.routineWhenBusy,
          report: state.routineReport,
          repeat: optionalPositiveInt(state.routineRepeat) ?? null,
          limits: routineLimits(),
        })
      } else {
        const created = await automationApi().create({
          name: state.routineName.trim(),
          botID: bot().id,
          sessionID: bot().sessionID,
          trigger,
          action: { type: "prompt", prompt: state.routinePrompt.trim(), to: { session: bot().sessionID } },
          whenBusy: state.routineWhenBusy,
          report: state.routineReport,
          repeat: optionalPositiveInt(state.routineRepeat),
          limits: routineLimits(),
        })

        if (created.webhookSecret) setState("webhook", { id: created.id, secret: created.webhookSecret })
      }

      resetRoutineForm()
      await routinesActions.refetch()
    })
  }

  const whenBusyOptions: { value: "skip" | "deliver"; label: string }[] = [
    { value: "skip", label: language.t("bot.routines.whenBusy.skip") },
    { value: "deliver", label: language.t("bot.routines.whenBusy.deliver") },
  ]

  const reportOptions: { value: "message" | "silent"; label: string }[] = [
    { value: "message", label: language.t("bot.routines.report.message") },
    { value: "silent", label: language.t("bot.routines.report.silent") },
  ]

  const effectiveTools = createMemo(() => {
    if (bot().toolPreset === "reader") return READER_TOOLS

    if (bot().tools.length > 0) return [...bot().tools]

    return []
  })

  const run = async <T,>(action: () => Promise<T>) => {
    setState("busy", true)
    setState("error", false)

    try {
      const result = await action()
      setState("confirm", undefined)
      props.onAction()

      return result
    } catch {
      setState("error", true)
    } finally {
      setState("busy", false)
    }
  }

  const reset = () =>
    void run(() => api().reset({ botID: bot().id, payload: null })).then((value) => {
      if (value) props.onOpenSession(value.sessionID)
    })

  const save = () =>
    void run(() =>
      api().update({
        botID: bot().id,
        name: state.name.trim() || bot().name,
        description: state.description.trim(),
        persona: state.persona.trim(),
        avatar: state.avatar,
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
          <BotAvatar botID={bot().id} avatar={state.avatar} name={bot().name} class="size-12 shrink-0" />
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
          {tabButton("routines", "bot.details.routines")}
          {tabButton("delegations", "bot.details.delegations")}
          {tabButton("memory", "bot.details.memory")}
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

            <BotAvatarEditor
              botID={bot().id}
              name={state.name || bot().name}
              value={state.avatar}
              onChange={(avatar) => setState("avatar", avatar)}
            />

            <div class="flex flex-wrap items-center gap-1.5 border-t border-v2-border-border-base pt-3">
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
                    onClick={reset}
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

        <Show when={state.tab === "routines"}>
          <div class="flex flex-col gap-4">
            <Show when={state.webhook}>
              {(webhook) => (
                <div class="flex flex-col gap-1 rounded-[8px] bg-v2-background-bg-layer-1 px-3 py-2">
                  <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                    {language.t("bot.routines.webhookOnce")}
                  </span>
                  <code class="break-all font-mono text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                    POST /api/experimental/automation/{webhook().id}/webhook
                  </code>
                  <code class="break-all font-mono text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                    Bearer {webhook().secret}
                  </code>
                </div>
              )}
            </Show>

            <div class="flex flex-col gap-3">
              <span class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
                {language.t(state.editingRoutine ? "bot.routines.edit" : "bot.routines.new")}
              </span>
              <div class="flex flex-col gap-1.5">
                <label class={label} for="bot-routine-name">
                  {language.t("bot.field.name")}
                </label>
                <TextInput
                  id="bot-routine-name"
                  class="w-full"
                  value={state.routineName}
                  onInput={(event) => setState("routineName", event.currentTarget.value)}
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <label class={label} for="bot-routine-prompt">
                  {language.t("bot.routines.prompt")}
                </label>
                <Textarea
                  id="bot-routine-prompt"
                  class="w-full"
                  rows={3}
                  value={state.routinePrompt}
                  onInput={(event) => setState("routinePrompt", event.currentTarget.value)}
                />
              </div>
              <div class="flex flex-col gap-1.5">
                <label class={label} for="bot-routine-schedule">
                  {language.t("bot.routines.schedule")}
                </label>
                <TextInput
                  id="bot-routine-schedule"
                  class="w-full"
                  value={state.routineSchedule}
                  placeholder={language.t("bot.routines.schedulePlaceholder")}
                  onInput={(event) => setState("routineSchedule", event.currentTarget.value)}
                />
              </div>
              <div class="flex flex-wrap items-end gap-3">
                <div class="flex w-36 flex-col gap-1.5">
                  <label class={label} for="bot-routine-repeat">
                    {language.t("bot.routines.repeat")}
                  </label>
                  <TextInput
                    id="bot-routine-repeat"
                    class="w-full"
                    type="number"
                    min={1}
                    value={state.routineRepeat}
                    onInput={(event) => setState("routineRepeat", event.currentTarget.value)}
                  />
                </div>
                <div class="flex w-36 flex-col gap-1.5">
                  <label class={label} for="bot-routine-max-steps">
                    {language.t("bot.routines.maxSteps")}
                  </label>
                  <TextInput
                    id="bot-routine-max-steps"
                    class="w-full"
                    type="number"
                    min={1}
                    value={state.routineMaxSteps}
                    onInput={(event) => setState("routineMaxSteps", event.currentTarget.value)}
                  />
                </div>
                <div class="flex w-36 flex-col gap-1.5">
                  <label class={label} for="bot-routine-max-duration">
                    {language.t("bot.routines.maxDuration")}
                  </label>
                  <TextInput
                    id="bot-routine-max-duration"
                    class="w-full"
                    type="number"
                    min={1}
                    value={state.routineMaxDuration}
                    onInput={(event) => setState("routineMaxDuration", event.currentTarget.value)}
                  />
                </div>
              </div>
              <div class="flex flex-wrap items-end gap-3">
                <div class="flex min-w-44 flex-1 flex-col gap-1.5">
                  <span class={label}>{language.t("bot.field.toolPreset")}</span>
                  <Select
                    options={whenBusyOptions}
                    current={whenBusyOptions.find((option) => option.value === state.routineWhenBusy)}
                    value={(option) => option.value}
                    label={(option) => option.label}
                    placement="bottom-start"
                    gutter={6}
                    onSelect={(option) => option && setState("routineWhenBusy", option.value)}
                  />
                </div>
                <div class="flex min-w-44 flex-1 flex-col gap-1.5">
                  <span class={label}>{language.t("bot.routines.report.message")}</span>
                  <Select
                    options={reportOptions}
                    current={reportOptions.find((option) => option.value === state.routineReport)}
                    value={(option) => option.value}
                    label={(option) => option.label}
                    placement="bottom-start"
                    gutter={6}
                    onSelect={(option) => option && setState("routineReport", option.value)}
                  />
                </div>
              </div>
              <div class="flex items-center gap-1.5">
                <Button
                  size="small"
                  variant="neutral"
                  disabled={state.busy || !state.routineName.trim() || !state.routinePrompt.trim() || !routineTrigger()}
                  onClick={submitRoutine}
                >
                  {language.t(state.editingRoutine ? "bot.routines.save" : "bot.routines.create")}
                </Button>
                <Show when={state.editingRoutine}>
                  <Button size="small" variant="ghost" disabled={state.busy} onClick={resetRoutineForm}>
                    {language.t("bot.action.cancel")}
                  </Button>
                </Show>
              </div>
            </div>

            <div class="flex flex-col gap-1.5 border-t border-v2-border-border-base pt-3">
              <Show
                when={!routines.loading && (routines() ?? []).length > 0}
                fallback={
                  <Show when={routines.loading} fallback={<p class="text-[13px] text-v2-text-text-muted">{language.t("bot.routines.empty")}</p>}>
                    <Loader />
                  </Show>
                }
              >
                <For each={routines() ?? []}>
                  {(routine) => (
                    <div class="flex flex-col gap-2 rounded-[8px] bg-v2-background-bg-layer-1 px-3 py-2">
                      <div class="flex items-center justify-between gap-3">
                        <span class="flex min-w-0 flex-col">
                          <span class="truncate text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
                            {routine.name}
                          </span>
                          <span class="truncate text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                            {triggerLabel(routine, language)}
                            {routine.nextDueAt ? ` · ${relativeTime(routine.nextDueAt, language)}` : ""}
                          </span>
                        </span>
                        <span class="flex shrink-0 items-center gap-1.5">
                          <Button
                            size="small"
                            variant="ghost"
                            disabled={state.busy || routine.status !== "active" || routine.trigger.type === "event"}
                            onClick={() =>
                              void run(() => automationApi().run({ automationID: routine.id })).then(() =>
                                routinesActions.refetch(),
                              )
                            }
                          >
                            {language.t("automations.action.runNow")}
                          </Button>
                          <Show when={routine.status !== "done"}>
                            <Button
                              size="small"
                              variant="ghost"
                              disabled={state.busy}
                              onClick={() =>
                                void run(() =>
                                  routine.status === "paused"
                                    ? automationApi().resume({ automationID: routine.id })
                                    : automationApi().pause({ automationID: routine.id }),
                                ).then(() => routinesActions.refetch())
                              }
                            >
                              {language.t(routine.status === "paused" ? "bot.action.resume" : "bot.action.pause")}
                            </Button>
                          </Show>
                          <Button
                            size="small"
                            variant="ghost"
                            disabled={state.busy || routine.status === "done"}
                            onClick={() => {
                              setState("editingRoutine", routine.id)
                              setState("routineName", routine.name)
                              setState("routinePrompt", routine.action.type === "prompt" ? routine.action.prompt : "")
                              setState("routineSchedule", triggerWords(routine.trigger))
                              setState("routineWhenBusy", routine.whenBusy ?? "skip")
                              setState("routineReport", routine.report ?? "message")
                              setState("routineRepeat", routine.repeat ? String(routine.repeat) : "")
                              setState("routineMaxSteps", routine.limits?.maxSteps ? String(routine.limits.maxSteps) : "")
                              setState(
                                "routineMaxDuration",
                                routine.limits?.maxDurationMs ? String(Math.round(routine.limits.maxDurationMs / 60_000)) : "",
                              )
                            }}
                          >
                            {language.t("bot.routines.edit")}
                          </Button>
                          <Show when={routine.status === "active"}>
                            <Button
                              size="small"
                              variant="ghost"
                              disabled={state.busy}
                              onClick={() =>
                                void run(() => automationApi().stop({ automationID: routine.id })).then(() =>
                                  routinesActions.refetch(),
                                )
                              }
                            >
                              {language.t("bot.routines.stop")}
                            </Button>
                          </Show>
                          <Button
                            size="small"
                            variant="ghost"
                            disabled={state.busy}
                            onClick={() =>
                              setState("expandedRoutine", state.expandedRoutine === routine.id ? "" : routine.id)
                            }
                          >
                            {language.t("bot.routines.runs")}
                          </Button>
                          <Show
                            when={state.confirmRoutine === routine.id}
                            fallback={
                              <Button
                                size="small"
                                variant="danger"
                                disabled={state.busy}
                                onClick={() => setState("confirmRoutine", routine.id)}
                              >
                                {language.t("bot.action.delete")}
                              </Button>
                            }
                          >
                            <Button
                              size="small"
                              variant="ghost"
                              disabled={state.busy}
                              onClick={() => setState("confirmRoutine", "")}
                            >
                              {language.t("bot.action.cancel")}
                            </Button>
                            <Button
                              size="small"
                              variant="danger"
                              disabled={state.busy}
                              onClick={() =>
                                void run(() => automationApi().delete({ automationID: routine.id })).then(() => {
                                  setState("confirmRoutine", "")

                                  return routinesActions.refetch()
                                })
                              }
                            >
                              {language.t("bot.action.delete")}
                            </Button>
                          </Show>
                        </span>
                      </div>
                      <Show when={state.expandedRoutine === routine.id}>
                        <div class="flex flex-col gap-1 border-t border-v2-border-border-base pt-2">
                          <Show
                            when={(routineRuns() ?? []).length > 0}
                            fallback={<span class="text-[12px] text-v2-text-text-muted">{language.t("bot.routines.empty")}</span>}
                          >
                            <For each={routineRuns() ?? []}>
                              {(run) => {
                                const content = () => (
                                  <>
                                    <span class="flex min-w-0 items-baseline gap-2 text-v2-text-text-base">
                                      <span class="min-w-0 truncate">
                                        #{run.runNumber} {run.outcome}
                                        {run.output ? ` — ${run.output}` : ""}
                                      </span>
                                    </span>
                                    <span class="shrink-0 text-v2-text-text-muted">
                                      {relativeTime(run.startedAt, language)}
                                    </span>
                                  </>
                                )

                                return (
                                  <Show
                                    when={run.sessionID}
                                    fallback={
                                      <div class="flex items-baseline justify-between gap-3 text-[12px] leading-[var(--line-height-compact)]">
                                        {content()}
                                      </div>
                                    }
                                  >
                                    {(sessionID) => (
                                      <button
                                        type="button"
                                        class="flex w-full cursor-pointer items-baseline justify-between gap-3 rounded-[4px] text-start text-[12px] leading-[var(--line-height-compact)] hover:bg-v2-background-bg-layer-02 focus-visible:-outline-offset-2"
                                        onClick={() => props.onOpenSession(sessionID())}
                                      >
                                        {content()}
                                      </button>
                                    )}
                                  </Show>
                                )
                              }}
                            </For>
                          </Show>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={state.tab === "memory"}>
          <div class="flex flex-col gap-4">
            <div class="flex flex-col gap-3">
              <span class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
                {language.t("bot.memory.add")}
              </span>
              <div class="flex flex-wrap items-end gap-3">
                <div class="flex min-w-44 flex-1 flex-col gap-1.5">
                  <span class={label}>{language.t("bot.memory.scopeLabel")}</span>
                  <Select
                    options={memoryScopeOptions}
                    current={memoryScopeOptions.find((option) => option.value === state.memoryScope)}
                    value={(option) => option.value}
                    label={(option) => option.label}
                    placement="bottom-start"
                    gutter={6}
                    onSelect={(option) => option && setState("memoryScope", option.value)}
                  />
                </div>
              </div>
              <Textarea
                class="w-full"
                rows={2}
                value={state.memoryText}
                onInput={(event) => setState("memoryText", event.currentTarget.value)}
              />
              <div>
                <Button
                  size="small"
                  variant="neutral"
                  disabled={state.busy || !state.memoryText.trim()}
                  onClick={() =>
                    void run(() =>
                      applyMemory(state.memoryScope, [{ action: "add", text: state.memoryText.trim() }]),
                    ).then(() => {
                      setState("memoryText", "")

                      return memoryActions.refetch()
                    })
                  }
                >
                  {language.t("bot.memory.add")}
                </Button>
              </div>
            </div>

            <TextInput
              class="w-full"
              type="search"
              value={state.memoryQuery}
              placeholder={language.t("bot.memory.search")}
              aria-label={language.t("bot.memory.search")}
              leadingIcon={<Icon name="magnifying-glass" />}
              onInput={(event) => setState("memoryQuery", event.currentTarget.value)}
            />

            <Show
              when={!memoryFiles.loading && (memoryFiles() ?? []).length > 0}
              fallback={
                <Show when={memoryFiles.loading} fallback={<p class="text-[13px] text-v2-text-text-muted">{language.t("bot.memory.empty")}</p>}>
                  <Loader />
                </Show>
              }
            >
              <For each={memoryFiles() ?? []}>
                {(file) => (
                  <div class="flex flex-col gap-2 border-t border-v2-border-border-base pt-3">
                    <div class="flex items-baseline justify-between gap-3">
                      <span class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
                        {language.t(`bot.memory.scope.${file.scope}`)}
                      </span>
                      <span class="shrink-0 text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                        {file.chars}/{file.limit}
                      </span>
                    </div>
                    <For each={file.entries.filter((entry) => !state.memoryQuery.trim() || entry.toLowerCase().includes(state.memoryQuery.trim().toLowerCase()))}>
                      {(entry) => (
                        <div class="flex flex-col gap-2 rounded-[8px] bg-v2-background-bg-layer-1 px-3 py-2">
                          <Show
                            when={state.editMemoryScope === file.scope && state.editMemoryOriginal === entry}
                            fallback={
                              <div class="flex items-start justify-between gap-3">
                                <span class="min-w-0 whitespace-pre-wrap break-words text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base">
                                  {entry}
                                </span>
                                <span class="flex shrink-0 items-center gap-1.5">
                                  <Button
                                    size="small"
                                    variant="ghost"
                                    disabled={state.busy}
                                    onClick={() => {
                                      setState("editMemoryScope", file.scope)
                                      setState("editMemoryOriginal", entry)
                                      setState("editMemoryText", entry)
                                    }}
                                  >
                                    {language.t("bot.memory.edit")}
                                  </Button>
                                  <Show
                                    when={state.confirmMemory === `${file.scope}\0${entry}`}
                                    fallback={
                                      <Button
                                        size="small"
                                        variant="danger"
                                        disabled={state.busy}
                                        onClick={() => setState("confirmMemory", `${file.scope}\0${entry}`)}
                                      >
                                        {language.t("bot.action.delete")}
                                      </Button>
                                    }
                                  >
                                    <Button
                                      size="small"
                                      variant="ghost"
                                      disabled={state.busy}
                                      onClick={() => setState("confirmMemory", "")}
                                    >
                                      {language.t("bot.action.cancel")}
                                    </Button>
                                    <Button
                                      size="small"
                                      variant="danger"
                                      disabled={state.busy}
                                      onClick={() =>
                                        void run(() =>
                                          applyMemory(file.scope, [{ action: "remove", oldText: entry }]),
                                        ).then(() => {
                                          setState("confirmMemory", "")

                                          return memoryActions.refetch()
                                        })
                                      }
                                    >
                                      {language.t("bot.action.delete")}
                                    </Button>
                                  </Show>
                                </span>
                              </div>
                            }
                          >
                            <div class="flex flex-col gap-2">
                              <Textarea
                                class="w-full"
                                rows={3}
                                value={state.editMemoryText}
                                onInput={(event) => setState("editMemoryText", event.currentTarget.value)}
                              />
                              <div class="flex items-center justify-end gap-1.5">
                                <Button
                                  size="small"
                                  variant="ghost"
                                  disabled={state.busy}
                                  onClick={() => {
                                    setState("editMemoryScope", "")
                                    setState("editMemoryOriginal", "")
                                  }}
                                >
                                  {language.t("bot.action.cancel")}
                                </Button>
                                <Button
                                  size="small"
                                  variant="neutral"
                                  disabled={state.busy || !state.editMemoryText.trim()}
                                  onClick={() =>
                                    void run(() =>
                                      applyMemory(file.scope, [
                                        { action: "patch", oldText: entry, content: state.editMemoryText.trim() },
                                      ]),
                                    ).then(() => {
                                      setState("editMemoryScope", "")
                                      setState("editMemoryOriginal", "")

                                      return memoryActions.refetch()
                                    })
                                  }
                                >
                                  {language.t("bot.action.save")}
                                </Button>
                              </div>
                            </div>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </Show>

        <Show when={state.tab === "delegations"}>
          <div class="flex flex-col gap-2">
            <p class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
              {language.t("bot.details.delegationsNote")}
            </p>
            <Show
              when={!delegations.loading && (delegations() ?? []).length > 0}
              fallback={
                <Show when={delegations.loading} fallback={<p class="text-[13px] text-v2-text-text-muted">{language.t("bot.details.delegationsEmpty")}</p>}>
                  <Loader />
                </Show>
              }
            >
              <For each={delegations() ?? []}>
                {(delegation) => (
                  <details class="group rounded-[8px] bg-v2-background-bg-layer-1 px-3 py-2">
                    <summary class="flex cursor-pointer items-center justify-between gap-3">
                      <span class="flex min-w-0 items-center gap-2">
                        <span class="min-w-0 truncate text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
                          {delegation.description}
                        </span>
                        <span class="shrink-0 text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                          {delegation.fromBotID === bot().id
                            ? language.t("bot.delegations.sentTo", { name: botName(delegation.toBotID) })
                            : language.t("bot.delegations.receivedFrom", { name: botName(delegation.fromBotID) })}
                        </span>
                      </span>
                      <span class="flex shrink-0 items-center gap-2 text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                        <span>{language.t(`bot.delegations.status.${delegation.status}`)}</span>
                        <span>{relativeTime(delegation.time.created, language)}</span>
                      </span>
                    </summary>
                    <div class="mt-2 flex flex-col gap-2">
                      <p class="whitespace-pre-wrap text-[13px] leading-[var(--line-height-base)] text-v2-text-text-base">{delegation.prompt}</p>
                      <Button
                        size="small"
                        variant="ghost"
                        class="self-start"
                        onClick={() => props.onOpenSession(delegation.id)}
                      >
                        {language.t("bot.action.open")}
                      </Button>
                      <Show when={delegation.output}>
                        <p class="whitespace-pre-wrap rounded-[8px] bg-v2-background-bg-base px-3 py-2 text-[13px] leading-[var(--line-height-base)] text-v2-text-text-base">
                          {delegation.output}
                        </p>
                      </Show>
                      <Show when={delegation.error}>
                        <p class="whitespace-pre-wrap text-[13px] leading-[var(--line-height-base)] text-v2-text-text-base">{delegation.error}</p>
                      </Show>
                    </div>
                  </details>
                )}
              </For>
            </Show>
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
