/* oxlint-disable anti-slop/no-shape-in-symbol-names -- BotAvatar exposes Bloub's persisted body-shape option */

import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Index,
  onCleanup,
  onMount,
  Show,
  type ComponentProps,
} from "solid-js"
import {
  BotEngine,
  DEMI_VIEWBOX,
  RAYON,
  STATE_BY_ID,
  defaultCycle,
  lookTarget,
  NOTIF_BLUE,
  TURN_TIME,
  type Block,
  type BotFrame,
  type GazeScript,
  type StateId,
} from "./bloub/index.js"
import { clamp, easings } from "./bloub/math.js"
import { COLOR_BY_ID, DEFAULT_COLOR, DEFAULT_SHAPE, SHAPE_BY_ID, mixHex } from "./bloub/skins.js"
import { DEFAULT_EXPRESSION, EXPRESSION_BY_ID } from "./bloub/expressions.js"
import { resolveBloubAvatarConfig } from "./bot-avatar.js"

export function BotAvatar(
  props: Pick<ComponentProps<"svg">, "class"> & {
    botID: string
    avatar?: string
    name?: string
    size?: number
    shape?: string
    color?: string
    expression?: string
    paper?: string
    frozenAt?: number
    cycle?: Block[]
    state?: StateId
    block?: number
    playing?: boolean
    elapsed?: number
    follow?: boolean
    gaze?: GazeScript | null
    seek?: { block: number; elapsed: number; revision: number }
    onStateChange?: (state: StateId) => void
    onBlockChange?: (block: number) => void
    onPlayingChange?: (playing: boolean) => void
    onElapsedChange?: (elapsed: number) => void
  },
) {
  const config = createMemo(() =>
    props.shape !== undefined && props.color !== undefined && props.expression !== undefined && props.cycle !== undefined
      ? undefined
      : resolveBloubAvatarConfig(props.botID, props.avatar),
  )

  const shape = createMemo(() => props.shape ?? config()?.shape ?? DEFAULT_SHAPE)
  const color = createMemo(() => props.color ?? config()?.color ?? DEFAULT_COLOR)
  const expression = createMemo(() => props.expression ?? config()?.expression ?? DEFAULT_EXPRESSION)

  const cycle = createMemo(
    () => props.cycle ?? config()?.cycles.find((item) => item.id === config()?.activeCycleId)?.blocks ?? defaultCycle().blocks,
  )

  return (
    <BloubAvatarView
      class={props.class}
      name={props.name}
      size={props.size}
      shape={shape()}
      color={color()}
      expression={expression()}
      paper={props.paper}
      frozenAt={props.frozenAt}
      cycle={cycle()}
      state={props.state}
      block={props.block}
      playing={props.playing}
      elapsed={props.elapsed}
      follow={props.follow}
      gaze={props.gaze}
      seek={props.seek}
      onStateChange={props.onStateChange}
      onBlockChange={props.onBlockChange}
      onPlayingChange={props.onPlayingChange}
      onElapsedChange={props.onElapsedChange}
    />
  )
}

function BloubAvatarView(
  props: Pick<ComponentProps<"svg">, "class"> & {
    name?: string
    size?: number
    shape: string
    color: string
    expression: string
    paper?: string
    frozenAt?: number
    cycle: Block[]
    state?: StateId
    block?: number
    playing?: boolean
    elapsed?: number
    follow?: boolean
    gaze?: GazeScript | null
    seek?: { block: number; elapsed: number; revision: number }
    onStateChange?: (state: StateId) => void
    onBlockChange?: (block: number) => void
    onPlayingChange?: (playing: boolean) => void
    onElapsedChange?: (elapsed: number) => void
  },
) {
  const maskId = `bot-mask-${createUniqueId()}`
  const radii = createMemo(() => SHAPE_BY_ID.get(props.shape)?.radii ?? null)
  const ink = createMemo(() => COLOR_BY_ID.get(props.color)?.hex ?? "#0a0a0c")
  const face = createMemo(() => EXPRESSION_BY_ID.get(props.expression) ?? null)
  const currentBlock = () => props.block ?? local.block
  const currentState = () => props.state ?? local.state
  const currentPlaying = () => props.playing ?? local.playing
  const currentElapsed = () => props.elapsed ?? local.elapsed
  const initialBlock = props.block ?? 0
  const initialState = props.state ?? props.cycle[initialBlock]?.state ?? "idle"
  const engine = new BotEngine(RAYON, initialState, radii(), face())
  const [frame, setFrame] = createSignal<BotFrame>(engine.sample(props.frozenAt ?? 0), { equals: false })

  const local = {
    block: initialBlock,
    state: initialState,
    playing: props.playing ?? false,
    elapsed: props.elapsed ?? 0,
  }

  let raf = 0
  let nextAt = Infinity
  let last = 0
  let clock = 0
  let blockStart = 0
  let renderedBlock = initialBlock
  let renderedCycle = props.cycle
  let pointer: { x: number; y: number } | null = null
  let aiming = false
  let turnSince = 0
  let gazeSince = 0
  let scripted = false
  let seekRevision = -1
  let svg: SVGSVGElement | undefined

  const redrawFrozen = () => {
    if (props.frozenAt === undefined) return
    setFrame(engine.sample(props.frozenAt))
  }

  function apply(index: number, from = 0) {
    const item = props.cycle[index]

    if (!item) {
      nextAt = Infinity

      return
    }

    blockStart = clock - from
    local.block = index
    local.state = item.state
    local.elapsed = from
    renderedBlock = index
    props.onStateChange?.(item.state)
    props.onElapsedChange?.(from)
    engine.setState(item.state, clock)
    nextAt = currentPlaying() ? blockStart + item.duration : Infinity
    redrawFrozen()
  }

  function goToBlock(index: number) {
    local.block = index
    props.onBlockChange?.(index)
    apply(index)
  }

  createEffect(() => {
    engine.setShape(radii(), clock)
    redrawFrozen()
  })

  createEffect(() => {
    engine.setExpression(face(), clock)
    redrawFrozen()
  })

  createEffect(() => {
    const id = currentState()

    if (engine.state === id) return
    engine.setState(id, clock)
    redrawFrozen()
  })

  createEffect(() => {
    // Frozen thumbnails render their explicit state, not the cycle's first block.
    if (props.frozenAt !== undefined) return
    const blocks = props.cycle

    if (blocks === renderedCycle) return
    renderedCycle = blocks

    if (!blocks.length) {
      nextAt = Infinity

      return
    }

    const index = Math.min(currentBlock(), blocks.length - 1)

    if (index !== currentBlock()) {
      local.block = index
      props.onBlockChange?.(index)
      apply(index)

      return
    }

    if (renderedBlock !== index || engine.state !== blocks[index]!.state) {
      apply(index, currentElapsed())

      return
    }

    nextAt = currentPlaying() ? blockStart + blocks[index]!.duration : Infinity
  })

  createEffect(() => {
    if (props.frozenAt !== undefined) return
    const index = currentBlock()
    const item = props.cycle[index]

    if (!item) return

    if (renderedBlock === index && engine.state === item.state) return
    apply(index, currentElapsed())
  })

  createEffect(() => {
    if (props.frozenAt !== undefined) return
    const request = props.seek

    if (!request || request.revision < 0 || request.revision === seekRevision) return
    seekRevision = request.revision
    local.block = request.block
    apply(request.block, request.elapsed)
  })

  createEffect(() => {
    const on = currentPlaying()
    local.playing = on
    props.onPlayingChange?.(on)

    if (on && props.frozenAt === undefined) apply(currentBlock(), currentElapsed())
    else nextAt = Infinity
  })

  createEffect(() => {
    const blocks = props.cycle
    const index = currentBlock()

    if (blocks[index]) nextAt = currentPlaying() ? blockStart + blocks[index]!.duration : Infinity
  })

  createEffect(() => {
    const frozenAt = props.frozenAt

    if (frozenAt !== undefined) setFrame(engine.sample(frozenAt))
    else setFrame(engine.sample(clock))
  })

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return
    pointer = { x: event.clientX, y: event.clientY }
  }

  const onPointerLeave = () => (pointer = null)

  const release = () => {
    if (!aiming) return
    engine.setLook(null, clock, TURN_TIME)
    aiming = false
  }

  const aim = () => {
    if (!STATE_BY_ID.get(engine.state)?.baseFace) {
      release()

      return
    }

    const box = svg?.getBoundingClientRect()

    if (!box || box.width === 0 || box.height === 0) return

    if (!aiming) turnSince = clock
    const halfWidth = Math.max(1, window.innerWidth / 2)
    const halfHeight = Math.max(1, window.innerHeight / 2)
    engine.setLook(
      lookTarget({
        nx: pointer ? clamp((pointer.x - (box.left + box.width / 2)) / halfWidth, -1, 1) : 0,
        ny: pointer ? clamp((pointer.y - (box.top + box.height / 2)) / halfHeight, -1, 1) : 0,
        tour: easings.easeOutQuint(clamp((clock - turnSince) / TURN_TIME)),
        pointer: pointer !== null,
      }),
      clock,
    )
    aiming = true
  }

  const scriptedGaze = (run: GazeScript) => engine.setLook(run(clock - gazeSince), clock, 1 / 60)

  createEffect(() => {
    const run = props.gaze

    if (run) {
      gazeSince = clock
      scripted = true
      engine.setLook(run(0), clock - 1 / 60, 1 / 60)
      redrawFrozen()

      return
    }

    if (!scripted) return
    engine.setLook(null, clock)
    scripted = false
  })

  createEffect(() => {
    const follow = !!props.follow && props.frozenAt === undefined

    if (!follow) {
      release()

      return
    }

    window.addEventListener("pointermove", onPointerMove)
    document.addEventListener("pointerleave", onPointerLeave)
    onCleanup(() => {
      window.removeEventListener("pointermove", onPointerMove)
      document.removeEventListener("pointerleave", onPointerLeave)
    })
  })

  const tick = (ms: number) => {
    raf = requestAnimationFrame(tick)
    const dt = last ? Math.min((ms - last) / 1000, 0.064) : 0
    last = ms
    clock += dt

    if (currentPlaying()) {
      if (clock >= nextAt && props.cycle.length) goToBlock((currentBlock() + 1) % props.cycle.length)
      else {
        local.elapsed = clock - blockStart
        props.onElapsedChange?.(local.elapsed)
      }
    }

    if (props.follow) aim()
    else if (props.gaze) scriptedGaze(props.gaze)

    setFrame(engine.sample(clock))
  }

  onMount(() => {
    if (props.frozenAt !== undefined) return
    apply(currentBlock(), currentElapsed())
    raf = requestAnimationFrame(tick)
  })

  onCleanup(() => cancelAnimationFrame(raf))

  return (
    <svg
      ref={svg}
      class={props.class}
      width={props.size ?? 320}
      height={props.size ?? 320}
      viewBox={`${-DEMI_VIEWBOX} ${-DEMI_VIEWBOX} ${DEMI_VIEWBOX * 2} ${DEMI_VIEWBOX * 2}`}
      role={props.name ? "img" : "presentation"}
      aria-label={props.name}
      aria-hidden={!props.name ? "true" : undefined}
    >
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x={-DEMI_VIEWBOX}
          y={-DEMI_VIEWBOX}
          width={DEMI_VIEWBOX * 2}
          height={DEMI_VIEWBOX * 2}
        >
          <path d={frame().bodyPath} fill="#fff" />
          <Index each={frame().eyes}>
            {(eye) => <path d={eye().d} transform={eye().matrix} opacity={eye().alpha} fill="#000" />}
          </Index>
          <Show when={frame().notch}>
            {(notch) => <circle cx={notch().x} cy={notch().y} r={notch().r} fill="#000" />}
          </Show>
        </mask>

        <Index each={frame().arcs}>
          {(arc) => (
            <linearGradient
              id={`${maskId}-${arc().id}`}
              gradientUnits="userSpaceOnUse"
              x1={arc().grad.x1}
              y1={arc().grad.y1}
              x2={arc().grad.x2}
              y2={arc().grad.y2}
            >
              <Index each={arc().grad.stops}>
                {(stop, index) => <stop offset={index / (arc().grad.stops.length - 1)} stop-color={stop()} />}
              </Index>
            </linearGradient>
          )}
        </Index>
      </defs>

      <g fill="none" stroke-linecap="round">
        <Index each={frame().arcs}>
          {(arc) => (
            <path
              d={arc().back}
              stroke={`url(#${maskId}-${arc().id})`}
              stroke-width={arc().width}
              opacity={arc().opacity}
            />
          )}
        </Index>
      </g>

      <Show when={frame().dotsBehind}>
        <g>
          <Index each={frame().dots}>{(dot) => <Dot dot={dot()} ink={ink()} paper={props.paper} />}</Index>
        </g>
      </Show>

      <g opacity={frame().bodyAlpha}>
        <path d={frame().bodyPath} fill={props.paper ?? "#f9f9f9"} />
        <g mask={`url(#${maskId})`}>
          <rect
            x={-DEMI_VIEWBOX}
            y={-DEMI_VIEWBOX}
            width={DEMI_VIEWBOX * 2}
            height={DEMI_VIEWBOX * 2}
            fill={ink()}
          />
        </g>
      </g>

      <Show when={!frame().dotsBehind}>
        <g>
          <Index each={frame().dots}>{(dot) => <Dot dot={dot()} ink={ink()} paper={props.paper} />}</Index>
        </g>
      </Show>

      <Show when={frame().notif}>
        {(notif) => <circle cx={notif().x} cy={notif().y} r={notif().r} fill={NOTIF_BLUE} />}
      </Show>

      <g fill="none" stroke-linecap="round">
        <Index each={frame().arcs}>
          {(arc) => (
            <path
              d={arc().front}
              stroke={`url(#${maskId}-${arc().id})`}
              stroke-width={arc().width}
              opacity={arc().opacity}
            />
          )}
        </Index>
      </g>
    </svg>
  )
}

function Dot(props: { dot: BotFrame["dots"][number]; ink: string; paper?: string }) {
  const fill = () =>
    props.dot.color ?? (props.dot.depth === undefined ? props.ink : mixHex(props.paper ?? "#f9f9f9", props.ink, props.dot.depth))

  return (
    <Show
      when={props.dot.d}
      fallback={<circle fill={fill()} opacity={props.dot.opacity} cx={props.dot.x} cy={props.dot.y} r={props.dot.r} />}
    >
      {(path) => (
        <path
          fill={fill()}
          opacity={props.dot.opacity}
          d={path()}
          transform={`translate(${props.dot.x} ${props.dot.y}) rotate(${props.dot.rot ?? 0}) scale(${RAYON})`}
        />
      )}
    </Show>
  )
}
