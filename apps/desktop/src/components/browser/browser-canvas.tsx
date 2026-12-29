import { cn } from "@repo/ui/lib/utils"
import { useEffect, useRef } from "react"

import { watchFrames } from "@/lib/browser/frames"
import { showError } from "@/lib/errors"

interface Props {
  session: string
  /** What it shows, for people who can't see it. */
  label: string
  /** The window over other apps has a viewer of its own name. */
  viewer?: string
  className?: string
}

/** The page of a browser tab as it looks now. It only shows it. */
export function BrowserCanvas({ session, label, viewer, className }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!canvas.current) return
    return watchFrames(
      session,
      canvas.current,
      (error) => showError(error, "Couldn’t show the page"),
      viewer
    )
  }, [session, viewer])

  return (
    <canvas
      aria-label={label}
      className={cn(
        "block size-full opacity-0 transition-opacity duration-150 data-drawn:opacity-100 motion-reduce:transition-none",
        className
      )}
      ref={canvas}
      role="img"
    />
  )
}
