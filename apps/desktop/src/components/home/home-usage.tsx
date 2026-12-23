import { Button } from "@repo/ui/components/button"
import { Progress } from "@repo/ui/components/progress"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { useQueries } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect, useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import {
  arrivalClass,
  HomeBar,
  useArrivesLate,
} from "@/components/home/home-motion"
import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { useAgentStatuses } from "@/hooks/agents/use-agent-status"
import { agentUsageOptions } from "@/hooks/agents/use-agent-usage"
import { useUsageDialog } from "@/hooks/usage/use-usage-dialog"
import { useSettings } from "@/hooks/use-settings"
import { type AgentProvider, agentProviders } from "@/lib/agents/providers"
import {
  clampPercent,
  limitName,
  resetText,
  type UsageLevel,
  usageLevel,
} from "@/lib/agents/usage"
import { keepShape, readShape } from "@/lib/home/placeholder"
import type { UsageLimit } from "@/models/agents/usage"
import type { AgentId } from "@/models/chat"

const MINUTE_MS = 60_000

const SHAPE = "planLeft"
/** The windows most plans have, a 5-hour one and a week, as the first guess. */
const GUESS = 2

/** Each provider that reported last time, and how many windows it had. */
type UsageShape = { id: AgentId; windows: number }[]

function isUsageShape(value: unknown): value is UsageShape {
  return (
    Array.isArray(value) &&
    value.every(
      (row) =>
        agentProviders.some(({ id }) => id === row?.id) &&
        Number.isInteger(row?.windows) &&
        row.windows >= 0 &&
        row.windows <= 6
    )
  )
}

/** A row of the list: a provider, or a placeholder until they are known. */
type Row = {
  key: string
  provider?: AgentProvider
  /** `undefined` while they load. */
  limits?: UsageLimit[]
  /** How many windows to hold room for while they load. */
  windows: number
  isError?: boolean
}

const barClass: Record<UsageLevel, string> = {
  normal: "*:data-[slot=progress-track]:*:bg-primary",
  warning: "*:data-[slot=progress-track]:*:bg-warning",
  critical: "*:data-[slot=progress-track]:*:bg-destructive",
}

/** Grows a bar from the left, over the empty track it replaces. */
const fillClass =
  "*:data-[slot=progress-track]:*:animate-in *:data-[slot=progress-track]:*:duration-700 *:data-[slot=progress-track]:*:ease-panel *:data-[slot=progress-track]:*:slide-in-from-left motion-reduce:*:data-[slot=progress-track]:*:animate-none"

const leftClass: Record<UsageLevel, string> = {
  normal: "text-muted-foreground",
  warning: "text-warning",
  critical: "text-destructive",
}

/**
 * How much of each signed-in agent's plan is left, window by window. The bar
 * shows what is left, and turns `warning` and `destructive` as it runs low.
 *
 * While it loads, it holds the rows it had last time: the same providers with
 * empty bars, which fill in from the left as their limits arrive.
 */
export function HomeUsage() {
  const usageDialog = useUsageDialog()
  const statuses = useAgentStatuses()
  const signedIn = agentProviders.filter(
    (_, index) => statuses[index]?.data?.auth === "signedIn"
  )
  const usages = useQueries({
    queries: signedIn.map(({ id }) => agentUsageOptions(id)),
  })
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS)
    return () => clearInterval(timer)
  }, [])

  const [remembered] = useState(() => readShape(SHAPE, isUsageShape))
  const isChecking = statuses.some(({ isPending }) => isPending)
  const isLoading = isChecking || usages.some(({ isPending }) => isPending)
  const fillsIn = useArrivesLate(isLoading)
  const reporting: Row[] = signedIn.flatMap((provider, index) => {
    const usage = usages[index]
    if (usage?.data === null) return []
    const last = remembered?.find(({ id }) => id === provider.id)
    // One that didn't report last time waits until it does.
    if (usage?.isPending && remembered && !last) return []
    return [
      {
        key: provider.id,
        provider,
        limits: usage?.data,
        windows: last?.windows ?? GUESS,
        isError: usage?.isError,
      },
    ]
  })
  // Nothing to show yet isn't "nothing to show" until everything answered.
  const rows: Row[] =
    isLoading && reporting.length === 0
      ? isChecking && remembered?.length
        ? remembered.map(({ id, windows }) => ({
            key: id,
            provider: agentProviders.find((provider) => provider.id === id),
            windows,
          }))
        : [{ key: "placeholder", windows: GUESS }]
      : reporting

  const shape = isLoading
    ? undefined
    : JSON.stringify(
        reporting.map(({ key, limits }) => ({
          id: key,
          windows: limits?.length || 1,
        }))
      )
  useEffect(() => {
    if (shape !== undefined) keepShape(SHAPE, JSON.parse(shape))
  }, [shape])

  return (
    <HomeSection
      aside={
        <Button
          className="-mr-2 text-muted-foreground"
          onClick={usageDialog.open}
          size="xs"
          variant="ghost"
        >
          Details
        </Button>
      }
      title="Plan left"
    >
      {!isTauri() ? (
        <HomeEmpty>Plan limits are available in the desktop app.</HomeEmpty>
      ) : rows.length === 0 && signedIn.length > 0 ? (
        <div className={cn(fillsIn && arrivalClass)}>
          <HomeEmpty>Your signed-in agents don’t report plan limits.</HomeEmpty>
        </div>
      ) : rows.length === 0 ? (
        <div className={cn(fillsIn && arrivalClass)}>
          <NoProvider />
        </div>
      ) : (
        <ul
          aria-busy={isLoading}
          className="flex flex-col divide-y divide-border/60"
        >
          {rows.map((row) => (
            <ProviderLimits
              fillsIn={fillsIn}
              key={row.key}
              now={now}
              row={row}
            />
          ))}
        </ul>
      )}
    </HomeSection>
  )
}

/** One provider: its name, then a bar per window, or why there are none. */
function ProviderLimits({
  row: { provider, limits, windows, isError },
  now,
  fillsIn,
}: {
  row: Row
  now: number
  fillsIn: boolean
}) {
  return (
    <li className="flex flex-col gap-2.5 py-3">
      <div className="flex h-5 items-center gap-2 text-sm">
        {provider ? (
          <>
            <AgentIcon agent={provider.id} className="size-3.5" />
            <span className="truncate">{provider.cli}</span>
          </>
        ) : (
          <>
            <HomeBar className="size-3.5 rounded-full" />
            <HomeBar className="w-20" />
          </>
        )}
      </div>
      {isError ? (
        <Quiet>Couldn’t read its limits.</Quiet>
      ) : limits?.length === 0 ? (
        <Quiet>No plan limits on this account.</Quiet>
      ) : limits ? (
        limits.map((limit, index) => (
          <LimitLeft
            fillsIn={fillsIn}
            // biome-ignore lint/suspicious/noArrayIndexKey: limits can share a label
            key={`${limitName(limit)}-${index}`}
            limit={limit}
            now={now}
          />
        ))
      ) : (
        Array.from({ length: windows }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have only their place
          <LimitPlaceholder key={index} />
        ))
      )}
    </li>
  )
}

const limitGrid =
  "grid grid-cols-[3rem_minmax(0,1fr)_2.75rem] items-center gap-3"

/** A window on its way: its label and share as bars, and an empty track. */
function LimitPlaceholder() {
  return (
    <div aria-hidden="true" className={cn(limitGrid, "h-4")}>
      <HomeBar className="w-8" />
      <Progress className="*:data-[slot=progress-track]:h-1" value={0} />
      <span className="flex justify-end">
        <HomeBar className="w-7" />
      </span>
    </div>
  )
}

interface LimitProps {
  limit: UsageLimit
  now: number
  /** Whether it replaces a placeholder, so its bar fills in from the left. */
  fillsIn: boolean
}

/** Says a window's length in a word: "5h", "Week". */
function shortName({ windowMinutes, scope }: UsageLimit): string {
  const name = !windowMinutes
    ? "Limit"
    : windowMinutes === 7 * 24 * 60
      ? "Week"
      : windowMinutes % (24 * 60) === 0
        ? `${windowMinutes / (24 * 60)}d`
        : windowMinutes % 60 === 0
          ? `${windowMinutes / 60}h`
          : `${windowMinutes}m`
  return scope ? `${name} · ${scope}` : name
}

/**
 * One plan window: a bar of what is left and its share. When it resets is
 * in the tooltip, so the column stays calm.
 */
function LimitLeft({ limit, now, fillsIn }: LimitProps) {
  const used = clampPercent(limit.usedPercent)
  const left = Math.round(100 - used)
  const level = usageLevel(used)
  const name = limitName(limit)
  const reset = limit.resetsAt
    ? resetText(limit.resetsAt, now)
    : "No reset time"

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            className={cn(
              limitGrid,
              "h-4 cursor-default rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            )}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it opens a tooltip
            tabIndex={0}
          />
        }
      >
        <span
          className={cn(
            "truncate font-mono text-xs text-muted-foreground",
            fillsIn && arrivalClass
          )}
        >
          {shortName(limit)}
        </span>
        <Progress
          aria-label={`${name}: ${left}% left`}
          className={cn(
            "*:data-[slot=progress-track]:h-1",
            barClass[level],
            fillsIn && fillClass
          )}
          value={100 - used}
        />
        <span
          className={cn(
            "text-right font-mono text-xs tabular-nums",
            leftClass[level],
            fillsIn && arrivalClass
          )}
        >
          {left}%
        </span>
      </TooltipTrigger>
      <TooltipContent side="left">
        {name} · {reset}
      </TooltipContent>
    </Tooltip>
  )
}

function NoProvider() {
  const settings = useSettings()
  return (
    <div className="flex flex-col items-start gap-2 py-4 text-sm text-muted-foreground">
      Sign in to an agent to see what’s left of its plan.
      <Button
        onClick={() => settings.open("providers")}
        size="xs"
        variant="outline"
      >
        Open Providers
      </Button>
    </div>
  )
}

function Quiet({ children }: { children: string }) {
  return <p className="text-xs text-muted-foreground">{children}</p>
}
