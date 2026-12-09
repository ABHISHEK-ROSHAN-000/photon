/* oxlint-disable anti-slop/no-shape-in-symbol-names -- body shape is the user-facing and persisted avatar customization domain */

import { BotAvatar } from "@opencode/ui/bot-avatar"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Menu } from "@opencode/ui/menu"
import { TextInput } from "@opencode/ui/text-input"
import { For, Index, Show, createEffect, createMemo, createSignal, createUniqueId, onCleanup, onMount } from "solid-js"
import { createStore, produce } from "solid-js/store"
import {
  BASE_SCALE,
  COLORS,
  EXPRESSIONS,
  MAX_BLOCS,
  MAX_CYCLES,
  MAX_ZOOM,
  MIN_ZOOM,
  POSES,
  SEQUENCE,
  SHAPES,
  STEP,
  blockAt,
  blocksWith,
  clampDuration,
  clampZoom,
  makeBlock,
  moveBlock,
  nextCycleId,
  offsetOf,
  ticksFor,
  totalDuration,
  uniqueName,
  type Block,
  type Cycle,
  type ShapeId,
  type ColorId,
  type ExpressionId,
  tourLook,
  mmss,
} from "@opencode/ui/bot-avatar-engine"
import {
  formatBloubAvatarConfig,
  resolveBloubAvatarConfig,
  randomBloubAvatarConfig,
  type BloubAvatarConfig,
} from "@opencode/ui/bot-avatar-spec"
import { useLanguage } from "@/runtime/i18n/language"
import {
  transitionCycleDialog,
  transitionPlayback,
  transitionTimelineInteraction,
  type CycleDialogEvent,
  type CycleDialogState,
  type PlaybackState,
  type TimelineInteraction,
  type TimelineInteractionEvent,
} from "./avatar-editor-machine"

const PREVIEW_AT = 1

export function BotAvatarEditor(props: {
  botID: string
  name: string
  value: string
  onChange: (value: string) => void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const config = createMemo(() => resolveBloubAvatarConfig(props.botID, props.value))

  const [state, setState] = createStore<{
    block: number
    elapsed: number
    playback: PlaybackState
    follow: boolean
    gaze: boolean
    seek: { block: number; elapsed: number; revision: number }
    cycleDialog: CycleDialogState
  }>({
    block: 0,
    elapsed: 0,
    playback: { status: "paused" },
    follow: false,
    gaze: false,
    seek: { block: 0, elapsed: 0, revision: -1 },
    cycleDialog: { status: "closed" },
  })

  const cycle = createMemo(() => config().cycles.find((item) => item.id === config().activeCycleId) ?? config().cycles[0]!)
  const currentState = createMemo(() => cycle().blocks[state.block]?.state ?? "idle")

  const cycleLabel = (item: Cycle, index: number) =>
    item.name || language.t(item.id === "defaut" ? "bot.avatar.cycle.defaultName" : "bot.avatar.cycle.numberedName", { number: index + 1 })

  const updateConfig = (next: BloubAvatarConfig) => props.onChange(formatBloubAvatarConfig(next))

  const updateCycle = (id: string, update: Partial<Cycle>) =>
    updateConfig({ ...config(), cycles: config().cycles.map((item) => (item.id === id ? { ...item, ...update } : item)) })

  const resetCycle = () =>
    setState({
      block: 0,
      elapsed: 0,
      playback: transitionPlayback(state.playback, { type: "paused" }),
      seek: { block: 0, elapsed: 0, revision: state.seek.revision + 1 },
    })

  const selectCycle = (id: string) => {
    updateConfig({ ...config(), activeCycleId: id })
    resetCycle()
  }

  const createCycle = (requestedName: string) => {
    if (config().cycles.length >= MAX_CYCLES) return
    const name = uniqueName(requestedName, config().cycles)
    const next: Cycle = { id: nextCycleId(config().cycles), name, blocks: [makeBlock("idle")] }
    updateConfig({ ...config(), cycles: [...config().cycles, next], activeCycleId: next.id })
    resetCycle()
  }

  const renameCycle = (id: string, requestedName: string) => {
    const name = uniqueName(requestedName, config().cycles.filter((item) => item.id !== id))
    updateCycle(id, { name })
  }

  const removeCycle = (id: string) => {
    if (config().cycles.length <= 1) return
    const cycles = config().cycles.filter((item) => item.id !== id)
    const wasActive = config().activeCycleId === id
    const activeCycleId = wasActive ? cycles[0]!.id : config().activeCycleId
    updateConfig({ ...config(), cycles, activeCycleId })

    if (wasActive) resetCycle()
  }

  const changeBlocks = (blocks: Block[]) => updateCycle(cycle().id, { blocks })

  const dispatchCycleDialog = (event: CycleDialogEvent) => {
    const next = transitionCycleDialog(state.cycleDialog, event)

    if (next.state === state.cycleDialog) return false
    setState(produce((draft) => {
      draft.cycleDialog = next.state
    }))

    if (!next.effect) return true

    if (next.effect.type === "cycle.created") createCycle(next.effect.name)

    if (next.effect.type === "cycle.renamed") renameCycle(next.effect.cycleID, next.effect.name)

    if (next.effect.type === "cycle.removed") removeCycle(next.effect.cycleID)

    return true
  }

  const openCycleName = (mode: "create" | "rename", id?: string) => {
    if (config().cycles.length >= MAX_CYCLES && mode === "create") return
    const target = mode === "rename" ? config().cycles.find((item) => item.id === id) : undefined

    if (mode === "rename" && !target) return
    const draft = target ? cycleLabel(target, config().cycles.indexOf(target)) : uniqueName(language.t("bot.avatar.cycle.newName"), config().cycles)

    const opened = target
      ? dispatchCycleDialog({ type: "name.opened", mode: "rename", cycleID: target.id, draft })
      : dispatchCycleDialog({ type: "name.opened", mode: "create", draft })

    if (!opened) return
    void dialog.push(
      () => (
        <CycleNameDialog
          title={language.t(mode === "create" ? "bot.avatar.cycle.new" : "bot.avatar.cycle.rename")}
          label={language.t("bot.avatar.cycle.name")}
          submitLabel={language.t(mode === "create" ? "bot.avatar.cycle.create" : "bot.avatar.cycle.rename")}
          value={() => state.cycleDialog.status === "naming" ? state.cycleDialog.draft : ""}
          onDraft={(value) => dispatchCycleDialog({ type: "name.changed", value })}
          onSubmit={(value) => dispatchCycleDialog({ type: "name.submitted", value })}
        />
      ),
      () => dispatchCycleDialog({ type: "dismissed" }),
    )
  }

  const openCycleRemoval = (id: string) => {
    if (config().cycles.length <= 1) return
    const target = config().cycles.find((item) => item.id === id)

    if (!target) return

    if (!dispatchCycleDialog({ type: "remove.opened", cycleID: id })) return
    void dialog.push(
      () => (
        <CycleDeleteDialog
          title={language.t("bot.avatar.cycle.deleteTitle")}
          detail={language.t("bot.avatar.cycle.deleteConfirm", {
            name: cycleLabel(target, config().cycles.indexOf(target)),
          })}
          cancelLabel={language.t("bot.action.cancel")}
          confirmLabel={language.t("bot.avatar.cycle.delete")}
          onConfirm={() => dispatchCycleDialog({ type: "remove.confirmed" })}
        />
      ),
      () => dispatchCycleDialog({ type: "dismissed" }),
    )
  }

  const seek = (seconds: number) => {
    const next = blockAt(cycle().blocks, seconds)
    setState({
      block: next.index,
      elapsed: next.elapsed,
      seek: { block: next.index, elapsed: next.elapsed, revision: state.seek.revision + 1 },
    })
  }

  const elapsed = (value: number) => setState("elapsed", value)

  const block = (index: number) =>
    setState({
      block: index,
      elapsed: 0,
      seek: { block: index, elapsed: 0, revision: state.seek.revision + 1 },
    })

  const play = () => setState("playback", transitionPlayback(state.playback, { type: "toggle" }))

  return (
    <div class="flex min-h-0 flex-col gap-5">
      <section class="flex flex-wrap items-center gap-4 rounded-[10px] bg-v2-background-bg-layer-1 p-4">
        <BotAvatar
          botID={props.botID}
          name={props.name}
          shape={config().shape}
          color={config().color}
          expression={config().expression}
          state={currentState()}
          cycle={cycle().blocks}
          block={state.block}
          playing={state.playback.status === "playing"}
          follow={state.follow}
          gaze={state.gaze ? tourLook : null}
          seek={state.seek}
          onBlockChange={(index) => setState({ block: index, elapsed: 0 })}
          onElapsedChange={elapsed}
          class="size-28 shrink-0"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <span class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
            {language.t("bot.avatar.preview")}
          </span>
          <div class="flex flex-wrap items-center gap-1.5">
            <Button size="small" variant="neutral" onClick={play}>
              {language.t(state.playback.status === "playing" ? "bot.avatar.pause" : "bot.avatar.play")}
            </Button>
            <Button
              size="small"
              variant={state.follow ? "neutral" : "ghost"}
              aria-pressed={state.follow}
              onClick={() => setState({ follow: !state.follow, gaze: false })}
            >
              {language.t("bot.avatar.followPointer")}
            </Button>
            <Button
              size="small"
              variant={state.gaze ? "neutral" : "ghost"}
              aria-pressed={state.gaze}
              onClick={() => setState({ gaze: !state.gaze, follow: false })}
            >
              {language.t("bot.avatar.gazeTurn")}
            </Button>
            <Button size="small" variant="ghost" onClick={() => updateConfig(randomBloubAvatarConfig(config()))}>
              {language.t("bot.action.shuffle")}
            </Button>
          </div>
          <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
            {language.t(`bot.avatar.state.${currentState()}`)} · {mmss(offsetOf(cycle().blocks, state.block) + state.elapsed)}
          </span>
        </div>
      </section>

      <section class="flex flex-col gap-2">
        <h3 class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
          {language.t("bot.avatar.shape")}
        </h3>
        <div class="grid grid-cols-4 gap-1.5 sm:grid-cols-8" role="group" aria-label={language.t("bot.avatar.shape")}>
          <For each={SHAPES}>
            {(item) => (
              <button
                type="button"
                class="flex min-w-0 flex-col items-center gap-1 rounded-[8px] border p-1.5 text-center"
                classList={{
                  "border-v2-border-border-strong bg-v2-background-bg-layer-1": config().shape === item.id,
                  "border-transparent hover:bg-v2-background-bg-layer-1": config().shape !== item.id,
                }}
                aria-label={language.t("bot.avatar.shapeOption", { shape: language.t(`bot.avatar.shape.${item.id}`) })}
                aria-pressed={config().shape === item.id}
                onClick={() => updateConfig({ ...config(), shape: item.id })}
              >
                <BotAvatar
                  botID={props.botID}
                  shape={item.id}
                  color={config().color}
                  expression={config().expression}
                  cycle={cycle().blocks}
                  state="idle"
                  frozenAt={PREVIEW_AT}
                  class="size-9"
                />
                <span class="text-[11px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                  {language.t(`bot.avatar.shape.${item.id}`)}
                </span>
              </button>
            )}
          </For>
        </div>
      </section>

      <section class="flex flex-col gap-2">
        <h3 class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
          {language.t("bot.avatar.expression")}
        </h3>
        <div class="grid grid-cols-4 gap-1.5 sm:grid-cols-8" role="group" aria-label={language.t("bot.avatar.expression")}>
          <For each={EXPRESSIONS}>
            {(item) => (
              <button
                type="button"
                class="flex min-w-0 flex-col items-center gap-1 rounded-[8px] border p-1.5 text-center"
                classList={{
                  "border-v2-border-border-strong bg-v2-background-bg-layer-1": config().expression === item.id,
                  "border-transparent hover:bg-v2-background-bg-layer-1": config().expression !== item.id,
                }}
                aria-label={language.t("bot.avatar.expressionOption", { expression: language.t(`bot.avatar.expression.${item.id}`) })}
                aria-pressed={config().expression === item.id}
                onClick={() => updateConfig({ ...config(), expression: item.id })}
              >
                <BotAvatar
                  botID={props.botID}
                  shape={config().shape}
                  color={config().color}
                  expression={item.id}
                  cycle={cycle().blocks}
                  state="idle"
                  frozenAt={PREVIEW_AT}
                  class="size-9"
                />
                <span class="text-[11px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                  {language.t(`bot.avatar.expression.${item.id}`)}
                </span>
              </button>
            )}
          </For>
        </div>
      </section>

      <section class="flex flex-col gap-2">
        <h3 class="text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
          {language.t("bot.avatar.color")}
        </h3>
        <div class="flex flex-wrap gap-1.5" role="group" aria-label={language.t("bot.avatar.color")}>
          <For each={COLORS}>
            {(item) => (
              <button
                type="button"
                class="flex size-8 items-center justify-center rounded-full border"
                classList={{
                  "border-v2-border-border-strong": config().color === item.id,
                  "border-transparent hover:border-v2-border-border-base": config().color !== item.id,
                }}
                aria-label={language.t("bot.avatar.colorOption", { color: language.t(`bot.avatar.color.${item.id}`) })}
                aria-pressed={config().color === item.id}
                onClick={() => updateConfig({ ...config(), color: item.id })}
              >
                <span class="size-5 rounded-full border border-black/10" style={{ "background-color": item.hex }} />
              </button>
            )}
          </For>
        </div>
      </section>

      <AvatarCycleEditor
        botID={props.botID}
        shape={config().shape}
        color={config().color}
        expression={config().expression}
        cycles={config().cycles}
        activeID={config().activeCycleId}
        block={state.block}
        elapsed={state.elapsed}
        label={cycleLabel}
        onCycleSelect={selectCycle}
        onRename={(id) => openCycleName("rename", id)}
        onCreate={() => openCycleName("create")}
        onRemove={openCycleRemoval}
        onBlock={block}
        onElapsed={elapsed}
        onSeek={seek}
        onBlocks={changeBlocks}
      />
    </div>
  )
}

function AvatarCycleEditor(props: {
  botID: string
  shape: ShapeId
  color: ColorId
  expression: ExpressionId
  cycles: Cycle[]
  activeID: string
  block: number
  elapsed: number
  label: (cycle: Cycle, index: number) => string
  onCycleSelect: (id: string) => void
  onRename: (id: string) => void
  onCreate: () => void
  onRemove: (id: string) => void
  onBlock: (block: number) => void
  onElapsed: (elapsed: number) => void
  onSeek: (seconds: number) => void
  onBlocks: (blocks: Block[]) => void
}) {
  const language = useLanguage()
  const [zoom, setZoom] = createSignal(1)
  const selected = createMemo(() => props.cycles.find((item) => item.id === props.activeID) ?? props.cycles[0]!)

  return (
    <section class="flex min-h-0 flex-col gap-3 border-t border-v2-border-border-base pt-4">
      <div class="flex flex-wrap items-center gap-2">
        <h3 class="me-auto text-[13px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-base">
          {language.t("bot.avatar.animations")}
        </h3>
        <Menu modal={false} placement="top-start" gutter={6}>
          <Menu.Trigger
            type="button"
            class="flex h-8 max-w-56 min-w-36 items-center gap-1.5 rounded-[6px] border border-v2-border-border-base bg-v2-background-bg-base px-2 text-start text-[13px] leading-[var(--line-height-compact)] text-v2-text-text-base hover:bg-v2-background-bg-layer-1"
            aria-label={language.t("bot.avatar.cycle.selected", {
              name: props.label(selected(), props.cycles.indexOf(selected())),
            })}
          >
            <span class="min-w-0 flex-1 truncate">{props.label(selected(), props.cycles.indexOf(selected()))}</span>
            <span aria-hidden="true" class="text-v2-text-text-muted">⌄</span>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content class="min-w-52">
              <Menu.RadioGroup aria-label={language.t("bot.avatar.cycle")} value={props.activeID} onChange={props.onCycleSelect}>
                <For each={props.cycles}>
                  {(item, index) => (
                    <Menu.RadioItem value={item.id} closeOnSelect>
                      {props.label(item, index())}
                    </Menu.RadioItem>
                  )}
                </For>
              </Menu.RadioGroup>
              <Menu.Separator />
              <Menu.Item onSelect={() => props.onRename(selected().id)}>
                {language.t("bot.avatar.cycle.renameCurrent", {
                  name: props.label(selected(), props.cycles.indexOf(selected())),
                })}
              </Menu.Item>
              <Menu.Item disabled={props.cycles.length <= 1} onSelect={() => props.onRemove(selected().id)}>
                {language.t("bot.avatar.cycle.deleteCurrent", {
                  name: props.label(selected(), props.cycles.indexOf(selected())),
                })}
              </Menu.Item>
              <Menu.Separator />
              <Menu.Item disabled={props.cycles.length >= MAX_CYCLES} onSelect={props.onCreate}>
                {language.t("bot.avatar.cycle.new")}
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu>
      </div>

      <AvatarTimeline
        botID={props.botID}
        shape={props.shape}
        color={props.color}
        expression={props.expression}
        blocks={selected().blocks}
        block={props.block}
        elapsed={props.elapsed}
        zoom={zoom()}
        onZoom={setZoom}
        onBlock={props.onBlock}
        onSeek={props.onSeek}
        onBlocks={props.onBlocks}
      />
    </section>
  )
}

function CycleNameDialog(props: {
  title: string
  label: string
  submitLabel: string
  value: () => string
  onDraft: (value: string) => void
  onSubmit: (value: string) => void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const formID = `bloub-cycle-name-${createUniqueId()}`

  const submit = (event: SubmitEvent) => {
    event.preventDefault()

    if (!props.value().trim()) return
    props.onSubmit(props.value())
    dialog.close()
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={props.title} />
      </DialogHeader>
      <DialogBody>
        <form id={formID} class="flex flex-col gap-3" onSubmit={submit}>
          <label class="flex flex-col gap-1.5 text-[12px] leading-[var(--line-height-compact)] font-medium text-v2-text-text-muted">
            {props.label}
            <TextInput
              class="w-full"
              maxLength={40}
              value={props.value()}
              autofocus
              onInput={(event) => props.onDraft(event.currentTarget.value)}
            />
          </label>
        </form>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dialog.close()}>
          {language.t("bot.action.cancel")}
        </Button>
        <Button type="submit" form={formID} variant="neutral" disabled={!props.value().trim()}>
          {props.submitLabel}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

function CycleDeleteDialog(props: {
  title: string
  detail: string
  cancelLabel: string
  confirmLabel: string
  onConfirm: () => void
}) {
  const dialog = useDialog()

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup title={props.title} description={props.detail} />
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dialog.close()}>
          {props.cancelLabel}
        </Button>
        <Button
          type="button"
          variant="danger"
          onClick={() => {
            props.onConfirm()
            dialog.close()
          }}
        >
          {props.confirmLabel}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

function AvatarTimeline(props: {
  botID: string
  shape: ShapeId
  color: ColorId
  expression: ExpressionId
  blocks: Block[]
  block: number
  elapsed: number
  zoom: number
  onZoom: (zoom: number) => void
  onBlock: (block: number) => void
  onSeek: (seconds: number) => void
  onBlocks: (blocks: Block[]) => void
}) {
  const language = useLanguage()

  const [state, setState] = createStore<{
    scroll: number
    overflowLeft: boolean
    overflowRight: boolean
    interaction: TimelineInteraction
  }>({ scroll: 0, overflowLeft: false, overflowRight: false, interaction: { status: "idle" } })

  let track: HTMLDivElement | undefined

  const dragMovedEvent: Extract<TimelineInteractionEvent, { type: "drag.moved" }> = {
    type: "drag.moved",
    clientX: 0,
    to: 0,
  }

  const scale = () => BASE_SCALE * props.zoom
  const total = createMemo(() => totalDuration(props.blocks))
  const at = createMemo(() => offsetOf(props.blocks, props.block) + props.elapsed)
  const ticks = createMemo(() => ticksFor(total(), scale()))
  const cardWidth = (index: number) => props.blocks[index]!.duration * scale()

  const interact = (event: TimelineInteractionEvent) => {
    const next = transitionTimelineInteraction(state.interaction, event)

    if (next === state.interaction) return
    setState(produce((draft) => {
      draft.interaction = next
    }))
  }

  const pointerSeconds = (event: PointerEvent) => {
    const box = track?.getBoundingClientRect()

    if (!box || !track) return 0

    return (event.clientX - box.left - track.clientLeft + track.scrollLeft) / scale()
  }

  const seekToPointer = (event: PointerEvent) =>
    props.onSeek(Math.max(0, Math.min(total() - 0.001, pointerSeconds(event))))

  const indexAt = (seconds: number) => {
    let end = 0

    for (let index = 0; index < props.blocks.length; index++) {
      end += props.blocks[index]!.duration

      if (seconds < end) return index
    }

    return props.blocks.length - 1
  }

  const setDuration = (index: number, wanted: number) => {
    const block = props.blocks[index]

    if (!block) return
    const duration = clampDuration(block.state, wanted)

    if (duration === block.duration) return
    props.onBlocks(props.blocks.map((item, i) => (i === index ? { ...item, duration } : item)))
  }

  const removeBlock = (index: number) => {
    if (props.blocks.length <= 1) return
    const focusIndex = Math.min(index, props.blocks.length - 2)
    props.onBlocks(props.blocks.filter((_, i) => i !== index))

    if (index < props.block) props.onBlock(props.block - 1)
    else if (props.block >= props.blocks.length - 1) props.onBlock(props.blocks.length - 2)
    requestAnimationFrame(() => track?.querySelectorAll<HTMLButtonElement>("[data-bloub-block]")[focusIndex]?.focus())
  }

  const shiftOf = (index: number) => {
    const drag = state.interaction

    if (drag.status !== "dragging" || !drag.moved) return 0

    if (index === drag.from) return drag.dx
    const width = cardWidth(drag.from)

    if (drag.to > drag.from && index > drag.from && index <= drag.to) return -width

    if (drag.to < drag.from && index >= drag.to && index < drag.from) return width

    return 0
  }

  const onBlockMove = (event: PointerEvent) => {
    if (state.interaction.status !== "dragging") return
    dragMovedEvent.clientX = event.clientX
    dragMovedEvent.to = indexAt(pointerSeconds(event))
    interact(dragMovedEvent)
  }

  const onBlockUp = (index: number) => {
    const interaction = state.interaction

    if (interaction.status !== "dragging") {
      interact({ type: "interaction.ended" })

      return
    }

    const drag = { from: interaction.from, to: interaction.to, moved: interaction.moved }
    interact({ type: "interaction.ended" })

    if (!drag.moved) {
      props.onBlock(index)

      return
    }

    if (drag.to === drag.from) return
    const selected = props.block === drag.from ? drag.to : props.block
    props.onBlocks(moveBlock(props.blocks, drag.from, drag.to))
    props.onBlock(selected)
  }

  const onResizeMove = (event: PointerEvent) => {
    const resize = state.interaction

    if (resize.status !== "resizing") return
    setDuration(resize.index, resize.startDuration + (event.clientX - resize.startX) / scale())
  }

  const onResizeDown = (index: number, event: PointerEvent & { currentTarget: HTMLElement }) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    interact({ type: "resize.started", index, startX: event.clientX, startDuration: props.blocks[index]!.duration })
  }

  const onBlockDown = (index: number, event: PointerEvent & { currentTarget: HTMLElement }) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    interact({ type: "drag.started", from: index, startX: event.clientX })
  }

  const reorder = (index: number, direction: -1 | 1) => {
    const to = index + direction

    if (to < 0 || to >= props.blocks.length) return
    props.onBlocks(moveBlock(props.blocks, index, to))
    props.onBlock(to)
    requestAnimationFrame(() => track?.querySelectorAll<HTMLButtonElement>("[data-bloub-block]")[to]?.focus())
  }

  const onBlockKeyDown = (index: number, event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      props.onBlock(index)

      return
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault()

      if (event.altKey) {
        reorder(index, -1)

        return
      }

      props.onSeek(Math.max(0, Math.min(total() - 0.001, at() - STEP)))

      return
    }

    if (event.key !== "ArrowRight") return
    event.preventDefault()

    if (event.altKey) {
      reorder(index, 1)

      return
    }

    props.onSeek(Math.max(0, Math.min(total() - 0.001, at() + STEP)))
  }

  const setZoomAt = (value: number, clientX?: number) => {
    if (!track) {
      props.onZoom(clampZoom(value))

      return
    }

    const oldScale = scale()
    const box = track.getBoundingClientRect()
    const x = clientX === undefined ? track.clientWidth / 2 : clientX - box.left - track.clientLeft
    const second = (track.scrollLeft + x) / oldScale
    props.onZoom(clampZoom(value))
    requestAnimationFrame(() => {
      if (!track) return
      track.scrollLeft = second * scale() - x
    })
  }

  const onScroll = () => {
    if (!track) return
    const scroll = track.scrollLeft
    const overflowLeft = scroll > 4
    const overflowRight = scroll + track.clientWidth < track.scrollWidth - 4

    if (state.scroll !== scroll) setState("scroll", scroll)

    if (state.overflowLeft !== overflowLeft) setState("overflowLeft", overflowLeft)

    if (state.overflowRight !== overflowRight) setState("overflowRight", overflowRight)
  }

  onMount(onScroll)

  createEffect(() => {
    const index = props.block
    const element = track

    if (!element || !props.blocks[index]) return
    const x = offsetOf(props.blocks, index) * scale()
    const width = cardWidth(index)

    if (x < element.scrollLeft || x + width > element.scrollLeft + element.clientWidth) {
      element.scrollTo({ left: Math.max(0, x - 24), behavior: "smooth" })
    }
  })

  createEffect(() => {
    total()
    scale()
    const frame = requestAnimationFrame(onScroll)
    onCleanup(() => cancelAnimationFrame(frame))
  })

  const onWheel = (event: WheelEvent) => {
    if (!track) return
    const unit = event.deltaMode === 1 ? 16 : 1

    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      setZoomAt(props.zoom * Math.exp((-event.deltaY * unit) / 180), event.clientX)

      return
    }

    if (track.scrollWidth <= track.clientWidth) return
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY

    if (!delta) return
    event.preventDefault()
    track.scrollLeft += delta * unit
  }

  const onRulerDown = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    interact({ type: "scrub.started" })
    seekToPointer(event)
  }

  const durationFormat = createMemo(
    () => new Intl.NumberFormat(language.intl(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  )

  const tickFormat = createMemo(() => new Intl.NumberFormat(language.intl(), { maximumFractionDigits: 1 }))
  const durationText = (seconds: number) => durationFormat().format(seconds)

  return (
    <div class="flex min-h-0 flex-col gap-2">
      <div class="flex items-center justify-between gap-3">
        <span class="text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
          {language.t("bot.avatar.timeline.position", { position: mmss(at()), duration: mmss(total()) })}
        </span>
        <label class="flex items-center gap-2 text-[12px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
          <span>{language.t("bot.avatar.timeline.zoom")}</span>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step="0.01"
            value={props.zoom}
            aria-label={language.t("bot.avatar.timeline.zoom")}
            onInput={(event) => setZoomAt(Number(event.currentTarget.value))}
          />
        </label>
      </div>

      <div class="relative">
        <div
          ref={track}
          class="min-h-32 overflow-x-auto overflow-y-hidden no-scrollbar rounded-[8px] border border-v2-border-border-base bg-v2-background-bg-base"
          dir="ltr"
          data-scrollable
          onScroll={onScroll}
          onWheel={onWheel}
        >
        <div class="relative flex h-28 flex-col" style={{ width: `${total() * scale() + 76}px` }}>
          <div
            class="relative h-7 shrink-0 cursor-ew-resize select-none"
            onPointerDown={onRulerDown}
            onPointerMove={(event) => state.interaction.status === "scrubbing" && seekToPointer(event)}
            onPointerUp={() => interact({ type: "interaction.ended" })}
            onPointerCancel={() => interact({ type: "interaction.ended" })}
          >
            <For each={ticks()}>
              {(tick) => (
                <span class="absolute bottom-1 flex items-end gap-1" style={{ transform: `translateX(${tick.t * scale()}px)` }}>
                  <span class="block w-px bg-v2-border-border-base" classList={{ "h-3": tick.major, "h-1.5": !tick.major }} />
                  <Show when={tick.major}>
                    <span class="text-[11px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                      {language.t("bot.avatar.timeline.tick", { time: tickFormat().format(tick.t) })}
                    </span>
                  </Show>
                </span>
              )}
            </For>
          </div>

          <ul class="flex flex-1 items-stretch" data-focus-scope>
            <Index each={props.blocks}>
              {(item, index) => {
                const selected = () => index === props.block
                const width = () => cardWidth(index)
                const name = () => language.t(`bot.avatar.state.${item().state}`)

                return (
                  <li
                    class="group relative shrink-0 pe-1"
                    classList={{
                      "z-20": state.interaction.status === "dragging" && state.interaction.moved && state.interaction.from === index,
                      "transition-transform duration-150 ease-out": state.interaction.status !== "dragging" || !state.interaction.moved,
                    }}
                    style={{ width: `${width()}px`, transform: shiftOf(index) ? `translateX(${shiftOf(index)}px)` : undefined }}
                  >
                    <button
                      type="button"
                      class="flex h-full w-full cursor-grab flex-col justify-between overflow-hidden rounded-[8px] px-1.5 py-1 text-start active:cursor-grabbing focus-visible:-outline-offset-2"
                      classList={{
                        "bg-v2-background-bg-layer-1 ring-2 ring-v2-border-border-strong ring-inset": selected(),
                        "bg-v2-background-bg-layer-1/60 hover:bg-v2-background-bg-layer-1": !selected(),
                        "scale-[1.02] opacity-75 shadow-lg": state.interaction.status === "dragging" && state.interaction.moved && state.interaction.from === index,
                      }}
                      aria-label={language.t("bot.avatar.timeline.blockLabel", { state: name(), duration: durationText(item().duration) })}
                      aria-current={selected() ? "true" : undefined}
                      aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight ArrowLeft ArrowRight"
                      data-bloub-block
                      onPointerDown={(event) => onBlockDown(index, event)}
                      onPointerMove={onBlockMove}
                      onPointerUp={() => onBlockUp(index)}
                      onPointerCancel={() => interact({ type: "interaction.ended" })}
                      onKeyDown={(event) => onBlockKeyDown(index, event)}
                      onClick={(event) => event.detail === 0 && props.onBlock(index)}
                    >
                      <span class="flex min-w-0 flex-1 items-center justify-center">
                        <Show when={width() > 44}>
                          <BotAvatar
                            botID={props.botID}
                            shape={props.shape}
                            color={props.color}
                            expression={props.expression}
                            cycle={props.blocks}
                            state={item().state}
                            size={Math.min(56, Math.max(30, width() * 0.5))}
                            frozenAt={POSES[item().state]}
                            paper={selected() ? "#ffffff" : "#f2f2f2"}
                            class="shrink-0"
                          />
                        </Show>
                      </span>
                      <Show when={width() > 50}>
                        <span class="text-center text-[11px] leading-[var(--line-height-compact)] font-medium tabular-nums text-v2-text-text-muted">
                          {durationText(item().duration)}
                        </span>
                      </Show>
                    </button>

                    <button
                      type="button"
                      class="absolute inset-y-2 end-0.5 w-1 cursor-ew-resize rounded-full bg-v2-icon-icon-muted opacity-0 transition group-hover:opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:-outline-offset-2"
                      aria-label={language.t("bot.avatar.timeline.resizeLabel", { state: name(), duration: durationText(item().duration) })}
                      onPointerDown={(event) => onResizeDown(index, event)}
                      onPointerMove={onResizeMove}
                      onPointerUp={() => interact({ type: "interaction.ended" })}
                      onPointerCancel={() => interact({ type: "interaction.ended" })}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
                        event.preventDefault()
                        setDuration(index, item().duration + (event.key === "ArrowRight" ? STEP : -STEP))
                      }}
                    />

                    <Show when={props.blocks.length > 1}>
                      <button
                        type="button"
                        class="absolute top-1 end-2 flex size-5 items-center justify-center rounded-full bg-v2-background-bg-layer-2 text-v2-text-text-base opacity-0 transition group-hover:opacity-100 hover:bg-v2-background-bg-layer-3 focus-visible:opacity-100 focus-visible:-outline-offset-2"
                        aria-label={language.t("bot.avatar.timeline.removeLabel", { state: name() })}
                        onClick={() => removeBlock(index)}
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </Show>
                  </li>
                )
              }}
            </Index>
            <li class="w-[72px] shrink-0 ps-1">
              <Menu modal={false} placement="top-end" gutter={8}>
                <Menu.Trigger
                  type="button"
                  class="flex h-full w-full items-center justify-center rounded-[8px] border-2 border-dashed border-v2-border-border-base text-[18px] leading-none text-v2-text-text-muted hover:text-v2-text-text-base focus-visible:-outline-offset-2"
                  aria-label={language.t("bot.avatar.timeline.add")}
                >
                  +
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content class="grid w-72 grid-cols-4 gap-1.5 p-2">
                    <For each={SEQUENCE}>
                      {(id) => (
                        <Menu.Item
                          class="h-auto min-h-0 w-full justify-center gap-1 px-1 py-1"
                          closeOnSelect
                          disabled={props.blocks.length >= MAX_BLOCS}
                          onSelect={() => props.onBlocks(blocksWith(props.blocks, id))}
                        >
                          <span class="flex flex-col items-center gap-1">
                            <BotAvatar
                              botID={props.botID}
                              shape={props.shape}
                              color={props.color}
                              expression={props.expression}
                              cycle={props.blocks}
                              state={id}
                              frozenAt={POSES[id]}
                              class="size-9"
                            />
                            <span class="text-center text-[10px] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                              {language.t(`bot.avatar.state.${id}`)}
                            </span>
                          </span>
                        </Menu.Item>
                      )}
                    </For>
                  </Menu.Content>
                </Menu.Portal>
              </Menu>
            </li>
          </ul>

          <div class="pointer-events-none absolute inset-y-0 start-0 w-0.5 rounded-full bg-v2-border-border-strong" style={{ transform: `translateX(${at() * scale()}px)` }}>
            <span class="absolute -start-[5px] -top-0.5 size-3 rounded-full border-2 border-v2-background-bg-base bg-v2-border-border-strong" />
          </div>
        </div>
        </div>
        <Show when={state.interaction.status === "scrubbing"}>
          <span
            class="pointer-events-none absolute top-0 z-10 -translate-y-full rounded-[6px] bg-v2-background-bg-layer-3 px-2 py-1 text-[11px] leading-[var(--line-height-compact)] tabular-nums text-v2-text-text-base shadow-[var(--v2-elevation-raised)]"
            style={{ transform: `translate(${at() * scale() - state.scroll}px, -70%)` }}
          >
            {language.t("bot.avatar.timeline.scrubbing", { time: durationText(at()) })}
          </span>
        </Show>
        <Show when={state.overflowLeft}>
          <div class="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-v2-background-bg-base to-transparent" />
        </Show>
        <Show when={state.overflowRight}>
          <div class="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-v2-background-bg-base to-transparent" />
        </Show>
      </div>
    </div>
  )
}
