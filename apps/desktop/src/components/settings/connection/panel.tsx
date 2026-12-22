import { type ReactNode, useRef } from "react"

import { useKeepFocus } from "@/hooks/use-keep-focus"

interface Props {
  name: string
  title: string
  description: string
  /** What the CLI's state means, when it isn't obvious. */
  message: string | null
  /** What is happening, for screen readers. */
  status: string
  /** Changes whenever a step replaces the controls that started it. */
  step: string
  error: string | undefined
  children: ReactNode
}

/** The selected connection: what it is, then everything to do with it. */
export function Panel({
  name,
  title,
  description,
  message,
  status,
  step,
  error,
  children,
}: Props) {
  const panelRef = useRef<HTMLElement>(null)
  useKeepFocus(panelRef, step)

  return (
    <section
      ref={panelRef}
      aria-label={name}
      tabIndex={-1}
      className="flex flex-col gap-5 outline-none"
    >
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">{title}</h3>
        <p className="max-w-prose text-muted-foreground">{description}</p>
        {message ? (
          <p className="max-w-prose text-muted-foreground">{message}</p>
        ) : null}
      </header>
      {/* Stays mounted, so screen readers announce what it changes to. */}
      <p role="status" className="sr-only">
        {status}
      </p>
      {children}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
