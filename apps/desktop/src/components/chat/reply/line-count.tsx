import { cn } from "@repo/ui/lib/utils"

import { PieceIn } from "@/components/chat/piece-in"

interface Props {
  added: number
  removed: number
  className?: string
}

/** How many lines a change adds and removes. */
export function LineCount({ added, removed, className }: Props) {
  if (!added && !removed) return null
  return (
    <PieceIn
      className={cn(
        "flex shrink-0 gap-1.5 font-mono text-xs tabular-nums",
        className
      )}
    >
      {added > 0 && <span className="text-success">+{added}</span>}
      {removed > 0 && <span className="text-destructive">−{removed}</span>}
    </PieceIn>
  )
}
