import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@repo/ui/components/hover-card"
import {
  useMessageScroller,
  useMessageScrollerVisibility,
} from "@repo/ui/components/message-scroller"
import { cn } from "@repo/ui/lib/utils"
import { memo, useCallback, useMemo, useState } from "react"

import { type OutlineEntry, outlineTurns } from "@/lib/chat/outline"
import type { ChatTurn } from "@/models/chat"

interface Props {
  turns: readonly ChatTurn[]
}

/** How much a tick grows, by its distance from the one pointed at. */
const GROWTH = [3, 2.25, 1.6, 1.25] as const

/**
 * A tick for every message, along the left edge of the thread. The ones in
 * view are brighter. Pointing at one magnifies it and its neighbors like a
 * dock, shows what was asked and how it was answered, and a click goes there.
 */
export function ChatOutline({ turns }: Props) {
  const entries = useMemo(() => outlineTurns(turns), [turns])
  const { visibleMessageIds } = useMessageScrollerVisibility()
  const { scrollToMessage } = useMessageScroller()
  const visible = useMemo(() => new Set(visibleMessageIds), [visibleMessageIds])
  const [pointed, setPointed] = useState<number | null>(null)
  const handleSelect = useCallback(
    (target: string) =>
      scrollToMessage(target, { align: "start", behavior: "smooth" }),
    [scrollToMessage]
  )

  // Only the first message in view is where the reader is.
  const current = entries.findIndex((entry) =>
    entry.items.some((item) => visible.has(item))
  )

  if (entries.length < 2) return null
  return (
    <nav
      aria-label="Messages"
      className="absolute top-1/2 left-0 z-10 flex max-h-[60%] -translate-y-1/2"
    >
      <div className="no-scrollbar flex min-h-0 scroll-fade flex-col overflow-y-auto py-2">
        {entries.map((entry, index) => {
          const distance =
            pointed === null
              ? Number.POSITIVE_INFINITY
              : Math.abs(index - pointed)
          return (
            <OutlineTick
              distance={Math.min(distance, GROWTH.length)}
              entry={entry}
              index={index}
              isCurrent={index === current}
              isInView={entry.items.some((item) => visible.has(item))}
              key={entry.id}
              onPoint={setPointed}
              onSelect={handleSelect}
            />
          )
        })}
      </div>
    </nav>
  )
}

interface TickProps {
  /** How far it is from the tick pointed at, up to the last that grows. */
  distance: number
  entry: OutlineEntry
  index: number
  /** Whether it's the first message in view, where the reader is. */
  isCurrent: boolean
  isInView: boolean
  onPoint: (index: number | null) => void
  onSelect: (target: string) => void
}

const OutlineTick = memo(function OutlineTick({
  distance,
  entry,
  index,
  isCurrent,
  isInView,
  onPoint,
  onSelect,
}: TickProps) {
  const growth = GROWTH[distance] ?? 1
  return (
    <HoverCard closeDelay={0} delay={80}>
      <HoverCardTrigger
        render={
          <button
            aria-current={isCurrent ? "location" : undefined}
            aria-label={entry.title}
            onClick={() => onSelect(entry.target)}
            onBlur={() => onPoint(null)}
            onFocus={() => onPoint(index)}
            onPointerEnter={() => onPoint(index)}
            onPointerLeave={() => onPoint(null)}
            type="button"
          />
        }
        className="flex h-2 w-9 shrink-0 cursor-pointer items-center rounded-sm px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          className={cn(
            "block h-0.5 w-2 origin-left rounded-full bg-muted-foreground/40 transition-[scale,background-color] duration-200 ease-panel motion-reduce:transition-none",
            isInView && "bg-muted-foreground/80",
            distance === 1 && "bg-foreground/60",
            distance === 0 && "bg-foreground"
          )}
          style={{ scale: `${growth} 1` }}
        />
      </HoverCardTrigger>
      <HoverCardContent
        align="center"
        className="flex w-72 flex-col gap-1 rounded-xl bg-popover/70 p-3 backdrop-blur-xl motion-reduce:animate-none"
        side="right"
        sideOffset={8}
      >
        <p className="truncate font-medium">{entry.title}</p>
        {entry.preview && (
          <p className="line-clamp-3 text-xs/relaxed text-muted-foreground">
            {entry.preview}
          </p>
        )}
      </HoverCardContent>
    </HoverCard>
  )
})
