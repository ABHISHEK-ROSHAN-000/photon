import { type ComponentProps } from "solid-js"

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="10" cy="10" r="4" fill="var(--icon-strong-base)" />
      <g stroke="var(--icon-base)" stroke-width="2" stroke-linecap="round">
        <path d="M10 1.5V4" />
        <path d="M10 16V18.5" />
        <path d="M1.5 10H4" />
        <path d="M16 10H18.5" />
        <path d="M4 4L5.8 5.8" />
        <path d="M14.2 14.2L16 16" />
        <path d="M16 4L14.2 5.8" />
        <path d="M5.8 14.2L4 16" />
      </g>
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 80 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="40" cy="50" r="16" fill="var(--icon-strong-base)" />
      <g stroke="var(--icon-base)" stroke-width="8" stroke-linecap="round">
        <path d="M40 12V24" />
        <path d="M40 76V88" />
        <path d="M2 50H14" />
        <path d="M66 50H78" />
        <path d="M13.1 23.1L21.6 31.6" />
        <path d="M58.4 68.4L66.9 76.9" />
        <path d="M66.9 23.1L58.4 31.6" />
        <path d="M21.6 68.4L13.1 76.9" />
      </g>
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 174 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <g>
        {/* p */}
        <path d="M18 30H6V18H18V30Z" fill="var(--icon-weak-base)" />
        <path d="M6 30H18V12H6V30ZM24 36H6V42H0V6H24V36Z" fill="var(--icon-base)" />
        {/* h */}
        <g transform="translate(30 0)">
          <path d="M18 18H6V12H18V18Z" fill="var(--icon-weak-base)" />
          <path d="M6 36H0V6H6V36ZM24 36H18V12H24V36ZM18 18H6V12H18V18Z" fill="var(--icon-base)" />
        </g>
        {/* o */}
        <g transform="translate(60 0)">
          <path d="M18 30H6V18H18V30Z" fill="var(--icon-weak-base)" />
          <path d="M18 12H6V30H18V12ZM24 36H0V6H24V36Z" fill="var(--icon-base)" />
        </g>
        {/* t */}
        <g transform="translate(90 0)">
          <path d="M24 12H0V6H24V12Z" fill="var(--icon-weak-base)" />
          <path d="M12 36H6V6H12V36ZM24 12H0V6H24V12Z" fill="var(--icon-base)" />
        </g>
        {/* o */}
        <g transform="translate(120 0)">
          <path d="M18 30H6V18H18V30Z" fill="var(--icon-weak-base)" />
          <path d="M18 12H6V30H18V12ZM24 36H0V6H24V36Z" fill="var(--icon-base)" />
        </g>
        {/* n */}
        <g transform="translate(150 0)">
          <path d="M18 36H6V18H18V36Z" fill="var(--icon-weak-base)" />
          <path d="M18 12H6V36H0V6H18V12ZM24 36H18V12H24V36Z" fill="var(--icon-base)" />
        </g>
      </g>
    </svg>
  )
}
