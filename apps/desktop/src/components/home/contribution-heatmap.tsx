import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { isTauri } from "@tauri-apps/api/core"
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useState,
} from "react"

import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { useGithubActivity } from "@/hooks/home/use-github-activity"
import { monthLabels, parseDay, streaks, toWeeks } from "@/lib/home/heatmap"
import type { ContributionDay } from "@/models/github"

const levelClass = [
  "bg-foreground/[0.06]",
  "bg-primary/30",
  "bg-primary/55",
  "bg-primary/80",
  "bg-primary",
] as const

/** The smallest a square gets, and the gap between squares. */
const MIN_CELL = 10
const GAP = 2
/** Room for the weekday names left of the squares. */
const LABELS_WIDTH = 44

const weekdays = ["", "Mon", "", "Wed", "", "Fri", ""] as const

const dayFormat = new Intl.DateTimeFormat("en", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})
const numberFormat = new Intl.NumberFormat("en")

/** Says what one day holds: "3 contributions on Tue, Dec 3". */
function describeDay({ count, date }: ContributionDay): string {
  const amount =
    count === 0
      ? "No contributions"
      : `${numberFormat.format(count)} contribution${count === 1 ? "" : "s"}`
  return `${amount} on ${dayFormat.format(parseDay(date))}`
}

/**
 * The GitHub account's past year, one square per day in GitHub's own
 * quartiles. Pointing at a day names it below the grid, so 371 squares don't
 * need 371 tooltips. A narrow window shows the latest weeks that fit, so a
 * square never shrinks below 10px.
 */
export function ContributionHeatmap() {
  const { data, error, isPending, refetch } = useGithubActivity()
  const days = data?.days
  const allWeeks = useMemo(() => toWeeks(days ?? []), [days])
  const [grid, setGrid] = useState<HTMLDivElement | null>(null)
  const [fits, setFits] = useState(Number.POSITIVE_INFINITY)
  const weeks = useMemo(
    () => (fits < allWeeks.length ? allWeeks.slice(-fits) : allWeeks),
    [allWeeks, fits]
  )

  // How many weeks fit, from the width the grid has.
  useLayoutEffect(() => {
    if (!grid) return
    const measure = () => {
      const width = grid.clientWidth - LABELS_WIDTH
      setFits(Math.max(1, Math.floor((width + GAP) / (MIN_CELL + GAP))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [grid])
  const months = useMemo(() => monthLabels(weeks), [weeks])
  const streak = useMemo(() => streaks(days ?? []), [days])
  const [pointed, setPointed] = useState<ContributionDay | null>(null)
  const today = days?.at(-1)?.date

  /** Finds the day under the pointer from its square's index. */
  function point(event: PointerEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement
    const week = Number(target.dataset.week)
    const weekday = Number(target.dataset.weekday)
    if (Number.isNaN(week) || Number.isNaN(weekday)) return
    setPointed(weeks[week]?.[weekday] ?? null)
  }

  return (
    <HomeSection
      aside={data && <span className="font-mono text-xs">@{data.login}</span>}
      title="Contributions"
    >
      {!isTauri() ? (
        <HomeEmpty>Contributions are available in the desktop app.</HomeEmpty>
      ) : error ? (
        <div className="flex flex-col items-start gap-2 py-4 text-sm text-muted-foreground">
          {error.message}
          <Button onClick={() => refetch()} size="xs" variant="outline">
            Try again
          </Button>
        </div>
      ) : isPending ? (
        <div
          aria-label="Reading contributions"
          className="flex flex-col gap-4 py-4"
          role="status"
        >
          <Skeleton className="h-4 w-72" />
          <Skeleton className="aspect-[53/7] w-full rounded-md" />
        </div>
      ) : (
        <div className="flex flex-col gap-4 pt-4">
          <p className="text-sm text-muted-foreground">
            <Figure>{numberFormat.format(data.total)}</Figure> contributions in
            the last year
            <Dot />
            <Figure>{streak.current}</Figure>-day streak
            <Dot />
            longest <Figure>{streak.longest}</Figure>
          </p>

          <div
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1.5"
            ref={setGrid}
          >
            <span />
            <div
              aria-hidden="true"
              className="grid text-xs text-muted-foreground"
              style={{
                columnGap: GAP,
                gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
              }}
            >
              {months.map(({ week, label }) => (
                <span
                  className="row-start-1 whitespace-nowrap"
                  key={`${week}-${label}`}
                  style={{ gridColumnStart: week + 1 }}
                >
                  {label}
                </span>
              ))}
            </div>
            <div
              aria-hidden="true"
              className="grid grid-rows-7 text-xs leading-none text-muted-foreground"
              style={{ rowGap: GAP }}
            >
              {weekdays.map((label, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are the days of the week
                <span className="flex items-center" key={index}>
                  {label}
                </span>
              ))}
            </div>
            <div
              aria-label={`${numberFormat.format(data.total)} contributions in the last year`}
              className="grid grid-flow-col grid-rows-7"
              onPointerLeave={() => setPointed(null)}
              onPointerOver={point}
              role="img"
              style={{
                gap: GAP,
                gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
              }}
            >
              {weeks.map((week, weekIndex) =>
                week.map((day, weekday) => (
                  <span
                    className={cn(
                      "aspect-square rounded-[2px]",
                      day
                        ? cn(
                            levelClass[day.level as 0 | 1 | 2 | 3 | 4],
                            "animate-appear hover:outline hover:outline-1 hover:outline-foreground/60 motion-reduce:animate-none",
                            day.date === today &&
                              "outline outline-1 outline-offset-1 outline-foreground/40"
                          )
                        : "invisible"
                    )}
                    data-week={weekIndex}
                    data-weekday={weekday}
                    // biome-ignore lint/suspicious/noArrayIndexKey: a square is its place in the year
                    key={`${weekIndex}-${weekday}`}
                    // The year fills in from left to right on its first showing.
                    style={
                      {
                        "--appear-delay": `${weekIndex * 6}ms`,
                      } as CSSProperties
                    }
                  />
                ))
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
            <span aria-live="polite" className="truncate tabular-nums">
              {pointed ? describeDay(pointed) : "\u00a0"}
            </span>
            <span
              aria-hidden="true"
              className="flex shrink-0 items-center gap-1"
            >
              Less
              {levelClass.map((className) => (
                <span
                  className={cn("size-2.5 rounded-[2px]", className)}
                  key={className}
                />
              ))}
              More
            </span>
          </div>
        </div>
      )}
    </HomeSection>
  )
}

function Figure({ children }: { children: ReactNode }) {
  return <span className="text-foreground tabular-nums">{children}</span>
}

function Dot() {
  return (
    <span aria-hidden="true" className="px-2">
      ·
    </span>
  )
}
