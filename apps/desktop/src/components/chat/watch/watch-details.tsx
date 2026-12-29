import { Button } from "@repo/ui/components/button"
import { Progress } from "@repo/ui/components/progress"
import { cn } from "@repo/ui/lib/utils"
import {
  ArrowUpRight,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
} from "lucide-react"
import type { ReactNode } from "react"

import { CheckStrip } from "@/components/chat/watch/check-strip"
import { ErrorDetails } from "@/components/error-details"
import { WorkingRing } from "@/components/working-ring"
import {
  formatClock,
  formatCountdown,
  formatSize,
  formatWait,
  hostNames,
  sortChecks,
  summarizeChecks,
} from "@/lib/chat/watches/progress"
import { watchErrorTitle } from "@/lib/chat/watches/state"
import { openLink } from "@/lib/external"
import type { Watch, WatchCheck, WatchNote } from "@/models/watch"

interface Props {
  watch: Watch
  now: number
  onCheckNow: () => void
}

/**
 * What rcode knows about a watch, under its title: what it last saw, then a
 * short timeline of when it started, what it told the agent and what's next.
 */
export function WatchDetails({ watch, now, onCheckNow }: Props) {
  return (
    <div className="flex flex-col gap-3 pt-0.5 pr-3 pb-3 pl-10">
      <WatchBody now={now} watch={watch} />
      {watch.status !== "approval" && (
        <Timeline now={now} onCheckNow={onCheckNow} watch={watch} />
      )}
    </div>
  )
}

function WatchBody({ watch, now }: Pick<Props, "watch" | "now">) {
  const { spec, snapshot } = watch
  if (!spec) return null
  if (watch.status === "approval" && spec.kind === "command") {
    return (
      <div className="flex flex-col gap-2">
        <Code>{spec.command}</Code>
        <Line>
          {watch.reason ?? "It runs on its own until it's done."} Stop ends it
          at any time.
        </Line>
      </div>
    )
  }
  switch (spec.kind) {
    case "pullRequest": {
      if (snapshot?.kind !== "pullRequest") {
        return (
          <Line>
            Reading the{" "}
            {spec.host === "gitlab" ? "merge request" : "pull request"}…
          </Line>
        )
      }
      return (
        <div className="flex flex-col gap-3">
          <Checks
            action={
              <Button
                className="-mr-2 text-muted-foreground"
                onClick={() => openLink(snapshot.url)}
                size="xs"
                variant="ghost"
              >
                {hostNames[snapshot.host]}
                <ArrowUpRight aria-hidden="true" />
              </Button>
            }
            checks={snapshot.checks}
          />
          <Notes notes={[...snapshot.reviews, ...snapshot.comments]} />
        </div>
      )
    }
    case "checks":
      return snapshot?.kind === "checks" ? (
        <Checks checks={snapshot.checks} />
      ) : (
        <Line>Reading the checks…</Line>
      )
    case "command": {
      const run = snapshot?.kind === "command" ? snapshot : undefined
      const until =
        spec.until === "change"
          ? "its output changes"
          : spec.until === "success"
            ? "it passes"
            : "it fails"
      return (
        <div className="flex flex-col gap-2">
          <Code>{spec.command}</Code>
          <Line>
            Runs every {formatWait(spec.every * 1000)} until {until}.
          </Line>
          {run?.output && <Output>{run.output}</Output>}
        </div>
      )
    }
    case "file": {
      const file = snapshot?.kind === "file" ? snapshot : undefined
      return (
        <div className="flex flex-col gap-2">
          <Code>{spec.path}</Code>
          <Line>
            {spec.text
              ? `Waiting for “${spec.text}” to appear`
              : "Waiting for any change"}
            {file?.exists
              ? ` · ${formatSize(file.size)}, changed ${formatClock(file.modified)}`
              : file
                ? " · not there yet"
                : ""}
          </Line>
          {file?.line && <Output>{file.line}</Output>}
        </div>
      )
    }
    case "process":
      return <Line>Process {spec.pid} · waiting for it to exit.</Line>
    case "url": {
      const answer = snapshot?.kind === "url" ? snapshot : undefined
      return (
        <div className="flex flex-col gap-2">
          <Code>{spec.url}</Code>
          <Line>
            Waiting for {spec.status ?? "a 2xx or 3xx answer"}
            {answer &&
              ` · last ${answer.status === null ? (answer.error ?? "no answer").toLowerCase().replace(/\.$/, "") : `answered ${answer.status}`}`}
          </Line>
        </div>
      )
    }
    case "timer": {
      const total = spec.after * 60_000
      const at = watch.createdAt + total
      const done = Math.min(100, Math.max(0, (1 - (at - now) / total) * 100))
      return (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-mono text-2xl tabular-nums">
              {formatCountdown(at - now)}
            </span>
            <span className="text-xs text-muted-foreground">
              goes off at {formatClock(at)}
            </span>
          </div>
          <Progress className="h-1" value={done} />
        </div>
      )
    }
  }
}

const checkIcons: Record<WatchCheck["status"], ReactNode> = {
  passed: <CircleCheck className="size-3.5 text-success" />,
  failed: <CircleX className="size-3.5 text-destructive" />,
  running: <WorkingRing className="size-3.5" />,
  queued: <CircleDashed className="size-3.5 text-muted-foreground" />,
  skipped: <CircleMinus className="size-3.5 text-muted-foreground" />,
  cancelled: <CircleMinus className="size-3.5 text-muted-foreground" />,
}

interface ChecksProps {
  checks: WatchCheck[]
  action?: ReactNode
}

/** The strip, what it means in words, then each check that isn't boring. */
function Checks({ checks, action }: ChecksProps) {
  if (!checks.length) {
    return (
      <div className="flex items-center justify-between gap-3">
        <Line>No checks reported yet.</Line>
        {action}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">
          {summarizeChecks(checks)}
        </span>
        {action}
      </div>
      <CheckStrip checks={checks} className="h-1.5" />
      <div className="-mx-1.5 overflow-hidden">
        <ul className="max-h-40 scroll-fade overflow-y-auto">
          {sortChecks(checks).map((check) => (
            <li key={check.name}>
              <button
                className={cn(
                  "group/check flex h-7 w-full items-center gap-2.5 rounded-md px-1.5 text-left outline-none",
                  check.url
                    ? "hover:bg-foreground/5 focus-visible:bg-foreground/5"
                    : "cursor-default"
                )}
                disabled={!check.url}
                onClick={() => check.url && openLink(check.url)}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className="flex size-4 shrink-0 items-center justify-center"
                >
                  {checkIcons[check.status]}
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    (check.status === "passed" ||
                      check.status === "skipped" ||
                      check.status === "cancelled") &&
                      "text-muted-foreground"
                  )}
                >
                  {check.name}
                </span>
                {check.url ? (
                  <ArrowUpRight
                    aria-label="Open its log"
                    className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover/check:opacity-100 group-focus-visible/check:opacity-100"
                  />
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {check.status}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function Notes({ notes }: { notes: WatchNote[] }) {
  if (!notes.length) return null
  const latest = notes
    .toSorted((a, b) => (b.updated ?? b.at).localeCompare(a.updated ?? a.at))
    .slice(0, 3)
  return (
    <ul className="flex flex-col gap-1.5 border-t border-border/60 pt-3">
      {latest.map((note) => (
        <li
          className="flex min-w-0 items-baseline gap-2"
          key={note.id ?? `${note.author}${note.at}`}
        >
          <span className="shrink-0 font-medium">{note.author}</span>
          {note.path && (
            <span className="max-w-[40%] shrink-0 truncate font-mono text-xs text-muted-foreground">
              {note.path.split("/").at(-1)}
              {note.line ? `:${note.line}` : ""}
            </span>
          )}
          <span className="min-w-0 truncate text-muted-foreground">
            {note.state === "commented"
              ? note.body || "commented"
              : note.state.replace("_", " ")}
          </span>
          {note.updated !== undefined && note.updated !== note.at && (
            <span className="shrink-0 text-xs text-muted-foreground/70">
              edited
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

type Moment = {
  key: string
  text: ReactNode
  at?: number
  tone: "past" | "told" | "next"
  /** Why a look went wrong, for its toast. */
  error?: string
}

/** Started, each message it sent, then what happens next. */
function Timeline({ watch, now, onCheckNow }: Props) {
  const moments: Moment[] = [
    {
      key: "start",
      text: "Started watching",
      at: watch.createdAt,
      tone: "past",
    },
    ...watch.events.map(
      (event): Moment => ({
        key: `event-${event.at}`,
        text: (
          <>
            Told the agent{" "}
            <span className="text-foreground">{event.title}</span>
          </>
        ),
        at: event.at,
        tone: "told",
      })
    ),
  ]
  if (watch.error) {
    moments.push({
      key: "error",
      text: "No answer on the last look",
      at: watch.checkedAt,
      tone: "past",
      error: watch.error,
    })
  }
  const isTimer = watch.spec?.kind === "timer"
  if (watch.status === "watching" && !isTimer) {
    moments.push({
      key: "next",
      text: `Next look in ${formatWait((watch.nextAt ?? now) - now)} · gives up at ${formatClock(watch.until)}`,
      tone: "next",
    })
  }

  return (
    <ol className="relative flex flex-col">
      <span
        aria-hidden="true"
        className="absolute top-3 bottom-3 left-[3px] w-px bg-border"
      />
      {moments.map((moment) => (
        <li
          className="relative flex h-6 items-center gap-3 text-xs"
          key={moment.key}
        >
          <span
            aria-hidden="true"
            className={cn(
              "size-[7px] shrink-0 rounded-full ring-2 ring-muted",
              moment.tone === "past" && "bg-muted-foreground/50",
              moment.tone === "told" && "bg-watching",
              moment.tone === "next" &&
                "border border-muted-foreground/60 bg-muted"
            )}
          />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {moment.text}
          </span>
          {moment.error && (
            <ErrorDetails
              message={moment.error}
              title={watchErrorTitle(watch)}
            />
          )}
          {moment.at !== undefined && (
            <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
              {formatClock(moment.at)}
            </span>
          )}
          {moment.tone === "next" && (
            <Button
              className="-mr-2 h-6 text-muted-foreground"
              onClick={onCheckNow}
              size="xs"
              variant="ghost"
            >
              Look now
            </Button>
          )}
        </li>
      ))}
    </ol>
  )
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="block rounded-lg bg-background/60 px-2.5 py-1.5 font-mono text-xs break-all ring-1 ring-foreground/5">
      {children}
    </code>
  )
}

function Output({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg bg-background/60 ring-1 ring-foreground/5">
      <pre className="max-h-32 scroll-fade overflow-auto px-2.5 py-1.5 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
        {children}
      </pre>
    </div>
  )
}

function Line({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>
}
