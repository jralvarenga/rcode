import { cn } from "@repo/ui/lib/utils"
import type { ComponentProps } from "react"

import { useIsNew } from "@/contexts/chat/arrival-context"

/**
 * Fades in anything new that isn't text the agent is writing, as one piece.
 * What changes inside it later doesn't bring it in again.
 */
export function PieceIn({ className, ...props }: ComponentProps<"div">) {
  const isNew = useIsNew()
  return (
    <div
      className={cn(
        isNew && "animate-appear motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  )
}
