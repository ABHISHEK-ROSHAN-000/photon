import { createUniqueId, type ComponentProps } from "solid-js"

export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 720 129"
      fill="none"
      classList={{
        [props.class ?? ""]: !!props.class,
        "overflow-visible [&_path]:[vector-effect:non-scaling-stroke]": props.outline,
      }}
    >
      <g opacity={props.muted === false ? 1 : 0.6} class="[[data-color-scheme=dark]_&]:opacity-100">
        <g mask={props.fade === false ? undefined : `url(#${mask})`}>
          <g
            transform="translate(144 1.5) scale(3)"
            opacity={props.muted === false ? 1 : 0.16 * 0.7}
            fill={props.outline ? "none" : "currentColor"}
            stroke={props.outline ? "currentColor" : undefined}
            stroke-width={props.outline ? 1 : undefined}
          >
            <g transform="translate(0 0)">
              <path
                pathLength={props.outline ? 1 : undefined}
                d="M6 30H18V12H6V30ZM24 36H6V42H0V6H24V36Z"
              />
            </g>
            <g transform="translate(24 0)">
              <path
                pathLength={props.outline ? 1 : undefined}
                d="M6 36H0V6H6V36ZM24 36H18V12H24V36ZM18 18H6V12H18V18Z"
              />
            </g>
            <g transform="translate(48 0)">
              <path
                pathLength={props.outline ? 1 : undefined}
                d="M18 12H6V30H18V12ZM24 36H0V6H24V36Z"
              />
            </g>
            <g transform="translate(72 0)">
              <path
                pathLength={props.outline ? 1 : undefined}
                d="M12 36H6V6H12V36ZM24 12H0V6H24V12Z"
              />
            </g>
            <g transform="translate(96 0)">
              <path
                pathLength={props.outline ? 1 : undefined}
                d="M18 12H6V30H18V12ZM24 36H0V6H24V36Z"
              />
            </g>
            <g transform="translate(120 0)">
              <path
                pathLength={props.outline ? 1 : undefined}
                d="M18 12H6V36H0V6H18V12ZM24 36H18V12H24V36Z"
              />
            </g>
          </g>
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="720" height="129">
          <rect width="720" height="129" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="360" y1="68" x2="360" y2="129" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
