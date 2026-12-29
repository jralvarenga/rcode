import { cn } from "@repo/ui/lib/utils"
import { motion, useReducedMotion } from "motion/react"

interface Section<Id extends string> {
  id: Id
  title: string
  rows: readonly unknown[]
  isPartial?: boolean
}

interface Props<Id extends string> {
  sections: readonly Section<Id>[]
  /** The section in view. */
  active: Id | undefined
  onSelect: (id: Id) => void
}

/** The sections by name with their counts, which jumps to each one. */
export function InboxIndex<Id extends string>({
  sections,
  active,
  onSelect,
}: Props<Id>) {
  const isReduced = useReducedMotion()
  return (
    <nav aria-label="Sections">
      <ul className="flex flex-col gap-0.5">
        {sections.map(({ id, title, rows, isPartial }) => {
          const isActive = id === active
          return (
            <li key={id}>
              <button
                aria-current={isActive ? "location" : undefined}
                className="group/section relative flex h-9 w-full items-center gap-2 rounded-lg pr-2 pl-3 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => onSelect(id)}
                type="button"
              >
                {isActive ? (
                  <motion.span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-muted"
                    layoutId="pull-request-section"
                    transition={
                      isReduced
                        ? { duration: 0 }
                        : { type: "spring", duration: 0.35, bounce: 0.12 }
                    }
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg transition-colors duration-100 group-hover/section:bg-muted/60 motion-reduce:transition-none"
                  />
                )}
                <span className="relative min-w-0 flex-1 truncate">
                  {title}
                </span>
                <SectionCount
                  className="relative"
                  count={rows.length}
                  isPartial={isPartial}
                />
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

interface CountProps {
  count: number
  isPartial?: boolean
  className?: string
}

/** How many a section has, in a pill. `+` when a host has more. */
export function SectionCount({ count, isPartial, className }: CountProps) {
  return (
    <span
      className={cn(
        "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border bg-background px-1.5 text-xs tabular-nums",
        count === 0 && "text-muted-foreground",
        className
      )}
    >
      {count}
      {isPartial ? "+" : ""}
    </span>
  )
}
