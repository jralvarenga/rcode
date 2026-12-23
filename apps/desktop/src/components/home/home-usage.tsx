import { Button } from "@repo/ui/components/button"
import { Progress } from "@repo/ui/components/progress"
import { Skeleton } from "@repo/ui/components/skeleton"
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
import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { useAgentStatuses } from "@/hooks/agents/use-agent-status"
import { agentUsageOptions } from "@/hooks/agents/use-agent-usage"
import { useUsageDialog } from "@/hooks/usage/use-usage-dialog"
import { useSettings } from "@/hooks/use-settings"
import { agentProviders } from "@/lib/agents/providers"
import {
  clampPercent,
  limitName,
  resetText,
  type UsageLevel,
  usageLevel,
} from "@/lib/agents/usage"
import type { UsageLimit } from "@/models/agents/usage"

const MINUTE_MS = 60_000

const barClass: Record<UsageLevel, string> = {
  normal: "*:data-[slot=progress-track]:*:bg-primary",
  warning: "*:data-[slot=progress-track]:*:bg-warning",
  critical: "*:data-[slot=progress-track]:*:bg-destructive",
}

const leftClass: Record<UsageLevel, string> = {
  normal: "text-muted-foreground",
  warning: "text-warning",
  critical: "text-destructive",
}

/**
 * How much of each signed-in agent's plan is left, window by window. The bar
 * shows what is left, and turns `warning` and `destructive` as it runs low.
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

  const isChecking = statuses.some(({ isPending }) => isPending)
  const reporting = signedIn.flatMap((provider, index) => {
    const usage = usages[index]
    if (usage?.data === null) return []
    return [{ provider, limits: usage?.data, isError: usage?.isError }]
  })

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
      ) : isChecking && reporting.length === 0 ? (
        <UsageSkeleton />
      ) : reporting.length === 0 && signedIn.length > 0 ? (
        <HomeEmpty>Your signed-in agents don’t report plan limits.</HomeEmpty>
      ) : reporting.length === 0 ? (
        <NoProvider />
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {reporting.map(({ provider, limits, isError }) => (
            <li className="flex flex-col gap-2.5 py-3" key={provider.id}>
              <div className="flex items-center gap-2 text-sm">
                <AgentIcon agent={provider.id} className="size-3.5" />
                <span className="truncate">{provider.cli}</span>
              </div>
              {isError ? (
                <Quiet>Couldn’t read its limits.</Quiet>
              ) : !limits ? (
                <Skeleton className="h-3 w-full" />
              ) : limits.length === 0 ? (
                <Quiet>No plan limits on this account.</Quiet>
              ) : (
                limits.map((limit, index) => (
                  <LimitLeft
                    // biome-ignore lint/suspicious/noArrayIndexKey: limits can share a label
                    key={`${limitName(limit)}-${index}`}
                    limit={limit}
                    now={now}
                  />
                ))
              )}
            </li>
          ))}
        </ul>
      )}
    </HomeSection>
  )
}

interface LimitProps {
  limit: UsageLimit
  now: number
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
function LimitLeft({ limit, now }: LimitProps) {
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
            className="grid cursor-default grid-cols-[3rem_minmax(0,1fr)_2.75rem] items-center gap-3 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it opens a tooltip
            tabIndex={0}
          />
        }
      >
        <span className="truncate font-mono text-xs text-muted-foreground">
          {shortName(limit)}
        </span>
        <Progress
          aria-label={`${name}: ${left}% left`}
          className={cn("*:data-[slot=progress-track]:h-1", barClass[level])}
          value={100 - used}
        />
        <span
          className={cn(
            "text-right font-mono text-xs tabular-nums",
            leftClass[level]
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

function UsageSkeleton() {
  return (
    <div
      aria-label="Reading plan limits"
      className="flex flex-col gap-3"
      role="status"
    >
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-full" />
    </div>
  )
}

function Quiet({ children }: { children: string }) {
  return <p className="text-xs text-muted-foreground">{children}</p>
}
