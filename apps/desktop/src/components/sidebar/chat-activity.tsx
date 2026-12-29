import { cn } from "@repo/ui/lib/utils"
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Variants,
} from "motion/react"

import { WatchSignal } from "@/components/chat/watch/watch-glyph"
import { WorkingRing } from "@/components/working-ring"
import type { Chat, ReachedLimit } from "@/models/chat"

interface Props {
  chat: Pick<Chat, "activity" | "status" | "limit">
}

interface Badge {
  label: string
  className: string
  /** The strokes of its sign, drawn one after the other on a 10×10 grid. */
  strokes: readonly string[]
  hasDot?: boolean
}

type BadgeId = "waiting" | "limited" | "resuming" | NonNullable<Chat["status"]>

const cross = ["M3.3 3.3 6.7 6.7", "M6.7 3.3 3.3 6.7"]

const badges: Partial<Record<BadgeId, Badge>> = {
  waiting: {
    label: "Needs your answer",
    className: "bg-question",
    strokes: ["M3.4 3.7a1.6 1.6 0 1 1 2.5 1.3c-.6.4-.9.6-.9 1.2"],
    hasDot: true,
  },
  limited: {
    label: "Usage limit reached",
    className: "bg-warning",
    strokes: ["M5 2.4V5.5"],
    hasDot: true,
  },
  resuming: {
    label: "Goes on when the usage limit resets",
    className: "bg-warning",
    strokes: ["M5 2.5V5.2L6.8 6.4"],
  },
  completed: {
    label: "Finished",
    className: "bg-success",
    strokes: ["M2.8 5.2 4.4 6.8 7.3 3.5"],
  },
  failed: {
    label: "Failed",
    className: "bg-destructive",
    strokes: cross,
  },
  interrupted: {
    label: "Stopped",
    className: "bg-destructive",
    strokes: cross,
  },
}

// `ease-panel`, like the rows around it.
const ease = [0.32, 0.72, 0, 1] as const

const sign: Variants = {
  hidden: { opacity: 0 },
  shown: { opacity: 1 },
  gone: { opacity: 0, scale: 0.6 },
}
const stroke: Variants = { hidden: { pathLength: 0 }, shown: { pathLength: 1 } }
const dot: Variants = { hidden: { scale: 0 }, shown: { scale: 1 } }

function limitBadge({ resumes }: ReachedLimit): BadgeId {
  return resumes ? "resuming" : "limited"
}

/**
 * How the work in a chat stands: going on, waiting for an answer, or over.
 * Its parts stay the same elements from one state to the next: the ring and
 * the disc have the same outline, so the disc fills the ring when the work
 * stops, changes color between results, and then has its sign drawn on it.
 * What is there from the start doesn't animate.
 */
export function ChatActivity({ chat: { activity, status, limit } }: Props) {
  const isReduced = useReducedMotion()
  const isRunning = activity === "running"
  const isWatching = activity === "watching"
  const id =
    isRunning || isWatching
      ? undefined
      : (activity ?? (limit ? limitBadge(limit) : status))
  const badge = id && badges[id]
  const label = isRunning ? "Working" : isWatching ? "Watching" : badge?.label
  const move = (duration: number, delay = 0) =>
    isReduced ? { duration: 0 } : { duration, delay, ease }

  return (
    <span
      aria-hidden={!label}
      aria-label={label}
      className="relative block size-4 shrink-0"
      role="img"
    >
      <AnimatePresence initial={false}>
        {isRunning && (
          <motion.span
            key="ring"
            animate={{ opacity: 1 }}
            className="absolute inset-0"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            transition={move(0.25)}
          >
            <WorkingRing />
          </motion.span>
        )}
        {isWatching && (
          <motion.span
            key="watch"
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-0 flex items-center justify-center"
            exit={{ opacity: 0, scale: 0.6 }}
            initial={{ opacity: 0, scale: 0.6 }}
            transition={move(0.25)}
          >
            <WatchSignal className="size-2.5" />
          </motion.span>
        )}
        {badge && (
          <motion.span
            key="disc"
            animate={{ opacity: 1, scale: 1 }}
            className={cn(
              "absolute inset-px rounded-full transition-[background-color] duration-250 ease-panel motion-reduce:transition-none",
              badge.className
            )}
            exit={{ opacity: 0, scale: 0.4 }}
            initial={{ opacity: 0, scale: 0.4 }}
            transition={move(0.25)}
          />
        )}
        {badge && (
          <motion.svg
            key={id}
            animate="shown"
            aria-hidden="true"
            className="absolute inset-0 size-4 text-background"
            exit="gone"
            fill="none"
            initial="hidden"
            transition={move(0.12)}
            variants={sign}
            // As big as the disc's box, since buttons resize the icons in them.
            viewBox="-3 -3 16 16"
          >
            {badge.strokes.map((d, index) => (
              <motion.path
                key={d}
                d={d}
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.5"
                transition={move(0.25, 0.1 + index * 0.08)}
                variants={stroke}
              />
            ))}
            {badge.hasDot && (
              <motion.circle
                cx="5"
                cy="8"
                fill="currentColor"
                r=".8"
                transition={move(0.15, 0.28)}
                variants={dot}
              />
            )}
          </motion.svg>
        )}
      </AnimatePresence>
    </span>
  )
}
