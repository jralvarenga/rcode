import type { FileDiff } from "@/models/agents/session"

interface Props {
  diff: FileDiff
  /** The lines of the biggest change, which fills the bar. */
  most: number
}

/** How big a change is next to the others. The counts beside it say the same. */
export function ChangeBar({ diff: { added, removed }, most }: Props) {
  return (
    <span
      aria-hidden="true"
      className="flex h-1 w-12 gap-px overflow-hidden rounded-full bg-muted max-sm:hidden"
    >
      {added > 0 && (
        <span
          className="min-w-0.5 rounded-full bg-success"
          style={{ width: `${(added / most) * 100}%` }}
        />
      )}
      {removed > 0 && (
        <span
          className="min-w-0.5 rounded-full bg-destructive"
          style={{ width: `${(removed / most) * 100}%` }}
        />
      )}
    </span>
  )
}
