import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { isTauri } from "@tauri-apps/api/core"
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from "react"

import {
  arrivalClass,
  HomeBar,
  useArrivesLate,
} from "@/components/home/home-motion"
import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { useGithubActivity } from "@/hooks/home/use-github-activity"
import { monthLabels, parseDay, streaks, toWeeks } from "@/lib/home/heatmap"
import { placeholderYear } from "@/lib/home/placeholder"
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

/** How each key moves through the grid, in weeks and days. */
const moves: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/**
 * The GitHub account's past year, one square per day in GitHub's own
 * quartiles. Pointing at a day names it below the grid, so 371 squares don't
 * need 371 tooltips. The grid is one tab stop, and the arrow keys move from
 * day to day and name each one the same way. A narrow window shows the
 * latest weeks that fit, so a square never shrinks below 10px.
 *
 * While GitHub is asked, the grid is already there with this year's months
 * and empty squares, and the colors sweep in from the left when it answers.
 */
export function ContributionHeatmap() {
  const id = useId()
  const { data, error, isPending, refetch } = useGithubActivity()
  const isLoading = isPending && !error
  const arrivesLate = useArrivesLate(isLoading)
  const placeholder = useMemo(() => (data ? [] : placeholderYear()), [data])
  const days = data?.days
  const allWeeks = useMemo(
    () => toWeeks(days ?? placeholder),
    [days, placeholder]
  )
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
  /**
   * The day the keyboard is on, by its date, so a resize that shows fewer or
   * more weeks keeps it. Its place is found in the weeks shown now.
   */
  const [focusedDate, setFocusedDate] = useState<string | null>(null)
  const focused = useMemo(() => {
    if (!focusedDate) return null
    for (const [week, row] of weeks.entries()) {
      const weekday = row.findIndex((day) => day?.date === focusedDate)
      if (weekday >= 0) return [week, weekday] as const
    }
    return null
  }, [focusedDate, weeks])
  const today = (days ?? placeholder).at(-1)?.date

  /** Moves the keyboard to a day, skipping the empty squares of the year's ends. */
  function focusDay(week: number, weekday: number): void {
    const day = weeks[week]?.[weekday]
    if (!day) return
    setFocusedDate(day.date)
    setPointed(day)
  }

  /** Starts on today, the last day of the grid. */
  function focusLast(): void {
    const week = weeks.length - 1
    const weekday = weeks[week]?.findLastIndex((day) => day !== null) ?? -1
    if (weekday >= 0) focusDay(week, weekday)
  }

  function focusGrid(): void {
    if (!focused) focusLast()
  }

  function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
    // The day may have left the grid as the window narrowed.
    if (!focused) {
      if (event.key in moves || event.key === "Home" || event.key === "End") {
        event.preventDefault()
        focusLast()
      }
      return
    }
    const [week, weekday] = focused
    const move = moves[event.key]
    if (move) {
      event.preventDefault()
      focusDay(week + move[0], weekday + move[1])
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      const row =
        event.key === "Home" ? weeks.keys() : [...weeks.keys()].reverse()
      for (const index of row) {
        if (weeks[index]?.[weekday]) {
          focusDay(index, weekday)
          return
        }
      }
    }
  }

  /** Finds the day under the pointer from its square's index. */
  function point(event: PointerEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement
    const week = Number(target.dataset.week)
    const weekday = Number(target.dataset.weekday)
    if (isLoading || Number.isNaN(week) || Number.isNaN(weekday)) return
    setPointed(weeks[week]?.[weekday] ?? null)
  }

  return (
    <HomeSection
      aside={
        data && (
          <span
            className={cn("font-mono text-xs", arrivesLate && arrivalClass)}
          >
            @{data.login}
          </span>
        )
      }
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
      ) : (
        <div aria-busy={isLoading} className="flex flex-col gap-4 pt-4">
          {data ? (
            <p
              className={cn(
                "truncate text-sm text-muted-foreground",
                arrivesLate && arrivalClass
              )}
            >
              <Figure>{numberFormat.format(data.total)}</Figure> contributions
              in the last year
              <Dot />
              <Figure>{streak.current}</Figure>-day streak
              <Dot />
              longest <Figure>{streak.longest}</Figure>
            </p>
          ) : (
            <div
              aria-label="Reading contributions"
              className="flex h-5 items-center"
              role="status"
            >
              <HomeBar className="w-72 max-w-full" />
            </div>
          )}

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
              aria-describedby={`${id}-day`}
              aria-hidden={isLoading}
              aria-label={
                data
                  ? `${numberFormat.format(data.total)} contributions in the last year. Use the arrow keys to read each day.`
                  : undefined
              }
              className="grid grid-flow-col grid-rows-7 rounded-[2px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              onBlur={() => {
                setFocusedDate(null)
                setPointed(null)
              }}
              onFocus={focusGrid}
              onKeyDown={moveFocus}
              onPointerLeave={() => {
                if (!focused) setPointed(null)
              }}
              onPointerOver={point}
              role="img"
              tabIndex={isLoading ? -1 : 0}
              style={{
                gap: GAP,
                gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`,
              }}
            >
              {weeks.map((week, weekIndex) =>
                week.map((day, weekday) => (
                  <span
                    className={cn(
                      "aspect-square rounded-[2px] transition-[background-color,opacity] duration-500 ease-out motion-reduce:transition-none",
                      day
                        ? cn(
                            levelClass[day.level as 0 | 1 | 2 | 3 | 4],
                            !isLoading &&
                              "hover:outline hover:outline-1 hover:outline-foreground/60",
                            day.date === today &&
                              "outline outline-1 outline-offset-1 outline-foreground/40",
                            focused?.[0] === weekIndex &&
                              focused[1] === weekday &&
                              "outline outline-2 outline-offset-1 outline-foreground"
                          )
                        : "pointer-events-none opacity-0"
                    )}
                    data-week={weekIndex}
                    data-weekday={weekday}
                    // biome-ignore lint/suspicious/noArrayIndexKey: a square is its place in the year
                    key={`${weekIndex}-${weekday}`}
                    // The colors sweep in from the left when they arrive.
                    style={
                      arrivesLate
                        ? { transitionDelay: `${weekIndex * 6}ms` }
                        : undefined
                    }
                  />
                ))
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
            <span
              aria-live="polite"
              className="truncate tabular-nums"
              id={`${id}-day`}
            >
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
