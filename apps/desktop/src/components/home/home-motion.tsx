import { cn } from "@repo/ui/lib/utils"
import { motion, useReducedMotion } from "motion/react"
import { type CSSProperties, type ReactNode, useState } from "react"

/**
 * A pulsing bar in place of text that is on its way. It only shows when
 * the wait passes 150ms, so a quick answer never flashes it. Size it with
 * `className`, the way the text it stands for would be.
 */
export function HomeBar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block h-3 shrink-0 animate-in rounded-sm delay-150 duration-300 fill-mode-backwards fade-in motion-reduce:animate-none",
        className
      )}
    >
      <span className="block size-full animate-pulse rounded-[inherit] bg-muted motion-reduce:animate-none" />
    </span>
  )
}

/**
 * Whether a section was still loading when Home opened, so what it loads can
 * fade in over the placeholder. What was there already just shows.
 */
export function useArrivesLate(isLoading: boolean): boolean {
  const [wasLoading] = useState(isLoading)
  return wasLoading
}

/** Fades in what replaces a placeholder of the same shape. */
export const arrivalClass =
  "animate-in duration-300 ease-out fade-in motion-reduce:animate-none"

/**
 * One part of Home coming in as the page opens: 6px up and in, a beat after
 * the part above it.
 */
export function HomeEnter({
  index,
  className,
  children,
}: {
  index: number
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "min-w-0 animate-appear motion-reduce:animate-none",
        className
      )}
      style={{ "--appear-delay": `${index * 50}ms` } as CSSProperties}
    >
      {children}
    </div>
  )
}

const closed = { height: 0, opacity: 0, overflow: "hidden" }
const open = {
  height: "auto",
  opacity: 1,
  // Only clipped while it moves, or it would cut off focus rings.
  transitionEnd: { overflow: "visible" },
}

/**
 * A row of a Home list that opens its own space when it appears, closes it
 * when it leaves and slides when the order changes, like the sidebar's rows.
 * Its list is an `AnimatePresence` with `initial={false}`, so the rows there
 * when Home opens stay still.
 */
export function HomeRow({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  const isReduced = useReducedMotion()
  return (
    <motion.li
      animate={open}
      className={className}
      exit={closed}
      initial={closed}
      layout="position"
      transition={{ duration: isReduced ? 0 : 0.25, ease: [0.32, 0.72, 0, 1] }}
    >
      {children}
    </motion.li>
  )
}
