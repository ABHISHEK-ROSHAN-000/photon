import { createUniqueId, type ComponentProps } from "solid-js"
import {
  botAvatarEyes,
  resolveBotAvatarSpec,
  type BotAvatarColor,
  type BotAvatarSilhouette,
} from "./bot-avatar.js"

const COLORS: Record<BotAvatarColor, { readonly base: string; readonly light: string }> = {
  violet: { base: "#7c3aed", light: "#a78bfa" },
  blue: { base: "#2563eb", light: "#60a5fa" },
  teal: { base: "#0d9488", light: "#2dd4bf" },
  green: { base: "#16a34a", light: "#4ade80" },
  orange: { base: "#ea580c", light: "#fb923c" },
  pink: { base: "#db2777", light: "#f472b6" },
  red: { base: "#dc2626", light: "#f87171" },
  yellow: { base: "#d97706", light: "#fbbf24" },
  brown: { base: "#92400e", light: "#b45309" },
  slate: { base: "#475569", light: "#94a3b8" },
}

function Silhouette(props: { silhouette: BotAvatarSilhouette; fill: string }) {
  switch (props.silhouette) {
    case "circle":
      return <circle cx="24" cy="24" r="21" fill={props.fill} />
    case "squircle":
      return <rect x="4" y="4" width="40" height="40" rx="14" fill={props.fill} />
    case "pebble":
      return (
        <path d="M24 4c9 0 20 7 20 20s-9 20-20 20S4 37 4 24 13 4 24 4Z" fill={props.fill} />
      )
    case "droplet":
      return (
        <path d="M24 3c3 8 16 17 16 27a16 16 0 1 1-32 0c0-10 13-19 16-27Z" fill={props.fill} />
      )
    case "arch":
      return <path d="M6 44V24a18 18 0 0 1 36 0v20Z" fill={props.fill} />
    case "triangle":
      return (
        <path
          d="M24 4Q26.5 4 28 6.5L44 38Q46.5 44 39 44H9Q1.5 44 4 38L20 6.5Q21.5 4 24 4Z"
          fill={props.fill}
        />
      )
    case "bean":
      return <ellipse cx="24" cy="24" rx="21" ry="15" transform="rotate(-24 24 24)" fill={props.fill} />
  }
}

export function BotAvatar(
  props: Pick<ComponentProps<"svg">, "class"> & {
    botID: string
    avatar?: string
    name?: string
  },
) {
  const gradient = createUniqueId()
  const spec = () => resolveBotAvatarSpec(props.botID, props.avatar)
  const palette = () => COLORS[spec().color]
  const eyes = () => botAvatarEyes(spec().seed)

  return (
    <svg
      viewBox="0 0 48 48"
      role="img"
      aria-label={props.name}
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color={palette().light} />
          <stop offset="100%" stop-color={palette().base} />
        </linearGradient>
      </defs>
      <Silhouette silhouette={spec().silhouette} fill={`url(#${gradient})`} />
      <ellipse
        cx={eyes().shine.x}
        cy={eyes().shine.y}
        rx="6"
        ry="3.6"
        fill="white"
        opacity="0.35"
        transform={`rotate(-24 ${eyes().shine.x} ${eyes().shine.y})`}
      />
      <ellipse cx={eyes().left.x} cy={eyes().left.y} rx={eyes().left.rx} ry={eyes().left.ry} fill="white" />
      <ellipse cx={eyes().right.x} cy={eyes().right.y} rx={eyes().right.rx} ry={eyes().right.ry} fill="white" />
    </svg>
  )
}
