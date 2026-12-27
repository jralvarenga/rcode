import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { AlarmClockCheck, Gauge, Play } from "lucide-react"

import { useNow } from "@/hooks/use-now"
import {
  formatCountdown,
  formatReset,
  isLimited,
  limitLabel,
} from "@/lib/chat/limits"
import type { ReachedLimit } from "@/models/chat"

interface Props {
  limit: ReachedLimit
  /** Goes on now, once the limit has reset. */
  onResume: () => void
  /** Chooses whether the agent goes on by itself when the limit resets. */
  onResumeAtReset: (resumes: boolean) => void
  onSnooze: () => void
}

/**
 * Says that the plan ran out, as a tab that rises from behind the composer,
 * and what can happen when it resets. Once it has, it offers to go on.
 */
export function LimitNotice({
  limit,
  onResume,
  onResumeAtReset,
  onSnooze,
}: Props) {
  const isWaiting = isLimited(limit)
  const now = useNow(isWaiting)
  const { isOver, resumes } = limit
  const Icon = resumes ? AlarmClockCheck : Gauge

  return (
    // The composer covers the bottom 12px, so its corners never show a gap.
    <div className="mx-4 -mb-3 grid grid-rows-[1fr] transition-[grid-template-rows,margin-bottom] duration-300 ease-panel motion-reduce:transition-none starting:mb-0 starting:grid-rows-[0fr]">
      <div className="min-h-0 overflow-hidden">
        <section
          aria-label="Usage limit"
          className={cn(
            "@container rounded-t-xl border border-b-0 pb-3 text-sm transition-colors duration-250 ease-panel motion-reduce:transition-none",
            isOver
              ? "border-border bg-muted/60"
              : "border-warning/30 bg-warning/10"
          )}
        >
          <div className="flex min-h-10 items-center gap-2 py-1.5 pr-1.5 pl-3">
            <Icon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                isOver ? "text-muted-foreground" : "text-warning"
              )}
            />
            <div
              className="flex min-w-0 flex-1 flex-col @lg:flex-row @lg:items-baseline @lg:gap-2"
              role="status"
            >
              <span className="truncate font-medium">
                {limitLabel(limit)} {isOver ? "has reset" : "reached"}
              </span>
              {isWaiting && (
                <span className="truncate text-muted-foreground">
                  {resumes ? "Resumes" : "Resets"}{" "}
                  <time dateTime={new Date(limit.resetsAt).toISOString()}>
                    {formatReset(limit.resetsAt, now)}
                  </time>
                </span>
              )}
            </div>
            {isWaiting && (
              <span
                aria-hidden="true"
                className="hidden shrink-0 px-1 font-mono text-xs text-muted-foreground tabular-nums @lg:block"
              >
                {formatCountdown(limit.resetsAt, now)}
              </span>
            )}
            {isWaiting && (
              <div className="flex shrink-0 items-center">
                <Button
                  className="hover:bg-foreground/5 dark:hover:bg-foreground/5"
                  onClick={() => onResumeAtReset(!resumes)}
                  size="xs"
                  variant="ghost"
                >
                  {resumes ? "Don’t resume" : "Resume at reset"}
                </Button>
                <Button
                  aria-label="Snooze until reset"
                  className="hover:bg-foreground/5 dark:hover:bg-foreground/5"
                  onClick={onSnooze}
                  size="xs"
                  title="Put this chat in Settled until the limit resets"
                  variant="ghost"
                >
                  Snooze
                  <span className="hidden @lg:inline">until reset</span>
                </Button>
              </div>
            )}
            {isOver && (
              <Button onClick={onResume} size="xs">
                <Play aria-hidden="true" />
                Resume work
              </Button>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
