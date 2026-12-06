import { Logo } from "@opencode/ui/logo"
import type { Accessor } from "solid-js"
import type { WordmarkEvent, WordmarkState } from "./wordmark-machine"

/** The interactive lodger is retired with the old wordmark; the type stays for the machine and lab. */
export type LodgerBall = {
  radius: () => number
  at: () => { x: number; y: number }
  place: (
    x: number,
    y: number,
    pose: { look: number; lookAngle: number; stretch: number; angle: number; squint: number; curl: number },
  ) => void
  blink: () => void
  done: () => void
}

export function NewSessionWordmark(props: {
  ref: (element: HTMLDivElement) => void
  state: Accessor<WordmarkState>
  onEvent: (event: WordmarkEvent) => void
  play?: boolean
  sound?: () => boolean
}) {
  return (
    <div
      data-component="new-session-wordmark"
      aria-hidden="true"
      class="pointer-events-none mx-auto w-full max-w-[720px] text-v2-background-bg-inverse"
    >
      <div ref={props.ref} data-slot="wordmark-box" class="relative mx-auto aspect-[174/42] w-4/5">
        <Logo class="size-full" />
      </div>
    </div>
  )
}
