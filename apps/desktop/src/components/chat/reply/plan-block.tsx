import { CollapsibleContent } from "@repo/ui/components/collapsible"
import {
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import { cn } from "@repo/ui/lib/utils"
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Variants,
} from "motion/react"
import { useEffect, useRef, useState } from "react"

import { WorkingRing } from "@/components/working-ring"
import type { PlanStep } from "@/models/agents/session"

const labels = { pending: "To do", running: "In progress", done: "Done" }

// `ease-panel`, like the sidebar's status icon.
const ease = [0.32, 0.72, 0, 1] as const

/** How long a list that was just finished stays open before it folds. */
const FOLD_DELAY = 1200

interface Props {
  steps: PlanStep[]
  explanation?: string
  /** Whether the agent is still working, so its current task turns. */
  isActive: boolean
}

/**
 * The agent's own task list, as a card that checks itself off while it works.
 * Once every task is done it folds into one line that opens it again: right
 * away when it was already finished, after a moment when it just was. One
 * left unfinished by a stopped reply stays open, and its line can fold it.
 */
export function PlanBlock({ steps, explanation, isActive }: Props) {
  const isReduced = useReducedMotion() ?? false
  const done = steps.filter(({ status }) => status === "done").length
  const isFinished = steps.length > 0 && done === steps.length
  const [isExpanded, setExpanded] = useState(!isFinished)
  const isHeld = useHeld(isFinished, isReduced ? 0 : FOLD_DELAY)
  // Finishing folds it, and a task added afterwards opens it again.
  useEffect(() => setExpanded(!isFinished), [isFinished])
  if (!steps.length) return null

  const isLive = isActive && !isFinished
  const hasLine = !isLive && !isHeld
  return (
    <TraceCollapsible onOpenChange={setExpanded} open={isExpanded || isHeld}>
      {hasLine && (
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceTitle>
              {isFinished
                ? `Finished ${steps.length === 1 ? "a task" : `${steps.length} tasks`}`
                : `Tasks, ${done} of ${steps.length} done`}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
      )}
      <CollapsibleContent className="h-(--collapsible-panel-height) min-w-0 overflow-hidden transition-[height] duration-300 ease-panel data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <section
          aria-label="Tasks"
          className={cn(
            "flex flex-col gap-3 rounded-xl border px-4 py-3.5",
            hasLine && "mt-2"
          )}
        >
          {explanation && <p className="leading-relaxed">{explanation}</p>}
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">Tasks</span>
            <TraceDescription className="tabular-nums">
              {done} of {steps.length}
            </TraceDescription>
          </div>
          <ol className="flex flex-col gap-2">
            <AnimatePresence initial={false}>
              {steps.map(({ text, status }, index) => (
                <motion.li
                  animate={{ opacity: 1, y: 0 }}
                  className="flex items-start gap-2.5"
                  exit={{ opacity: 0 }}
                  initial={{ opacity: 0, y: 4 }}
                  // biome-ignore lint/suspicious/noArrayIndexKey: two tasks can say the same, and a task keeps its place when renamed
                  key={index}
                  transition={
                    isReduced ? { duration: 0 } : { duration: 0.25, ease }
                  }
                >
                  <StepIcon
                    isActive={isActive}
                    isReduced={isReduced}
                    status={status}
                  />
                  <span
                    className={cn(
                      "min-w-0 leading-relaxed wrap-break-word transition-colors duration-250 ease-panel motion-reduce:transition-none",
                      status === "running"
                        ? "text-foreground"
                        : "text-muted-foreground"
                    )}
                  >
                    <span className="sr-only">{labels[status]}: </span>
                    {text}
                  </span>
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        </section>
      </CollapsibleContent>
    </TraceCollapsible>
  )
}

/** Whether a list finished just now, rather than at mount, for `delay` ms. */
function useHeld(isFinished: boolean, delay: number): boolean {
  const wasFinished = useRef(isFinished)
  const [isHeld, setHeld] = useState(false)
  useEffect(() => {
    const isNew = isFinished && !wasFinished.current
    wasFinished.current = isFinished
    if (!isNew || delay === 0) {
      // Reduced motion turned on midway folds it at once.
      if (!isFinished || delay === 0) setHeld(false)
      return
    }
    setHeld(true)
    const timer = setTimeout(() => setHeld(false), delay)
    return () => clearTimeout(timer)
  }, [isFinished, delay])
  return isHeld
}

const check: Variants = { hidden: { pathLength: 0 }, shown: { pathLength: 1 } }

interface IconProps {
  status: PlanStep["status"]
  isActive: boolean
  isReduced: boolean
}

/**
 * A task's state, as the sidebar shows a chat's: a dashed circle turns into
 * the working ring, which a disc fills when the task is done, and then its
 * check is drawn. What is there from the start doesn't animate.
 */
function StepIcon({ status, isActive, isReduced }: IconProps) {
  const move = (duration: number, delay = 0) =>
    isReduced ? { duration: 0 } : { duration, delay, ease }
  const ring = status === "running" ? (isActive ? "working" : "stopped") : null

  return (
    <span aria-hidden="true" className="relative mt-[0.3em] size-4 shrink-0">
      <AnimatePresence initial={false}>
        {status === "pending" && (
          <motion.svg
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            className="absolute inset-0 size-4 text-muted-foreground"
            exit={{ opacity: 0, scale: 0.8, rotate: 45 }}
            fill="none"
            initial={{ opacity: 0, scale: 0.8 }}
            key="pending"
            transition={move(0.25)}
            viewBox="0 0 16 16"
          >
            <circle
              cx="8"
              cy="8"
              r="6"
              stroke="currentColor"
              strokeDasharray="2.6 2.1"
              strokeLinecap="round"
              strokeWidth="1.4"
            />
          </motion.svg>
        )}
        {ring && (
          <motion.span
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-0"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0, scale: 0.8 }}
            key={ring}
            transition={move(0.25)}
          >
            {ring === "working" ? (
              <WorkingRing />
            ) : (
              <svg
                aria-hidden="true"
                className="size-4 text-muted-foreground"
                fill="none"
                viewBox="0 0 16 16"
              >
                <circle
                  cx="8"
                  cy="8"
                  r="6"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
              </svg>
            )}
          </motion.span>
        )}
        {status === "done" && (
          <motion.span
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-px rounded-full bg-muted-foreground"
            exit={{ opacity: 0, scale: 0.4 }}
            initial={{ opacity: 0, scale: 0.4 }}
            key="disc"
            transition={move(0.25)}
          />
        )}
        {status === "done" && (
          <motion.svg
            animate="shown"
            className="absolute inset-0 size-4 text-background"
            exit={{ opacity: 0 }}
            fill="none"
            initial="hidden"
            key="check"
            // As big as the disc's box, like the sidebar's signs.
            viewBox="-3 -3 16 16"
          >
            <motion.path
              d="M2.8 5.2 4.4 6.8 7.3 3.5"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.5"
              transition={move(0.25, 0.12)}
              variants={check}
            />
          </motion.svg>
        )}
      </AnimatePresence>
    </span>
  )
}
