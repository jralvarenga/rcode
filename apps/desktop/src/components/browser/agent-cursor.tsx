import { cn } from "@repo/ui/lib/utils"
import { MousePointer2 } from "lucide-react"
import { useEffect, useState } from "react"

import type { BrowserTab } from "@/lib/browser/store"

/** How long it stays bright after the agent moves it, like T3 Code's. */
const ACTIVE_MS = 700

interface Props {
  pointer: NonNullable<BrowserTab["pointer"]>
  scale: number
  isActing: boolean
}

/** Shows where the agent points, and a ring where it clicks. */
export function AgentCursor({ pointer, scale, isActing }: Props) {
  const { x, y, clicks } = pointer
  const [isActive, setActive] = useState(true)

  // biome-ignore lint/correctness/useExhaustiveDependencies: each move starts over.
  useEffect(() => {
    setActive(true)
    const timer = setTimeout(() => setActive(false), ACTIVE_MS)
    return () => clearTimeout(timer)
  }, [x, y, clicks])

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute top-0 left-0 z-10 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
        isActive || isActing ? "opacity-100" : "opacity-0"
      )}
      style={{ transform: `translate3d(${x * scale}px, ${y * scale}px, 0)` }}
    >
      {clicks > 0 && (
        <span
          className="absolute -top-2.5 -left-2.5 size-5 animate-ping rounded-full bg-primary/30 fill-mode-forwards [animation-iteration-count:1] motion-reduce:hidden"
          key={clicks}
        />
      )}
      <MousePointer2 className="relative size-5 -translate-x-0.5 -translate-y-0.5 fill-background stroke-2 text-primary drop-shadow-sm" />
    </div>
  )
}
