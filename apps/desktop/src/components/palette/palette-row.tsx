import { CommandItem } from "@repo/ui/components/command"
import { Kbd } from "@repo/ui/components/kbd"
import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

import { MarkedText } from "@/components/palette/marked-text"
import { markWords } from "@/lib/palette/match"
import type { TextSegment } from "@/models/message-search"

interface Props {
  id: string
  icon: ReactNode
  title: string
  words: readonly string[]
  /** Where it is, after its name. */
  place?: string
  /** A second line, with what was said. */
  line?: { from: string; segments: readonly TextSegment[] }
  /** What it has at the far end, before the time. */
  details?: ReactNode
  /** Its time or keys, which ↵ takes the place of while it's highlighted. */
  end?: ReactNode
  onSelect: (event: Event) => void
}

/** One result: an icon, a name and where it is, and quiet details. */
export function PaletteRow({
  id,
  icon,
  title,
  words,
  place,
  line,
  details,
  end,
  onSelect,
}: Props) {
  return (
    <CommandItem
      className={cn("gap-2.5 px-2.5", line ? "h-13" : "h-9")}
      onSelect={onSelect}
      value={id}
    >
      <span
        className={cn(
          "flex size-4 shrink-0 items-center justify-center text-muted-foreground",
          line && "mb-4.5"
        )}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate">
            <MarkedText segments={markWords(title, words)} />
          </span>
          {place && (
            <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">
              {place}
            </span>
          )}
        </span>
        {line && (
          <span className="truncate text-xs text-muted-foreground">
            {line.from}: <MarkedText segments={line.segments} />
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {details}
        <span className="grid min-w-8 justify-items-end *:col-start-1 *:row-start-1">
          <span className="group-data-highlighted/command-item:invisible">
            {end}
          </span>
          <Kbd
            aria-hidden="true"
            className="invisible -my-0.5 bg-foreground/10 group-data-highlighted/command-item:visible"
          >
            ↵
          </Kbd>
        </span>
      </span>
    </CommandItem>
  )
}
