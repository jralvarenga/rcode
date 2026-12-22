import { cn } from "@repo/ui/lib/utils"
import type { ComponentProps } from "react"

import { useIsNew } from "@/contexts/chat/arrival-context"

/** Brings anything that isn't plain text in like the text, as one piece. */
export function PieceIn({ className, ...props }: ComponentProps<"div">) {
  const isNew = useIsNew()
  return (
    <div
      className={cn(
        isNew && "animate-text-in motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  )
}
