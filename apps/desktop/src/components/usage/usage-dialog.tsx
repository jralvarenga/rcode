import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { useIsFetching, useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { useEffect, useState } from "react"

import { UsageLimits } from "@/components/usage/usage-limits"
import { UsageOverview } from "@/components/usage/usage-overview"
import { UsageProviderFilter } from "@/components/usage/usage-provider-filter"
import { UsageSkeleton } from "@/components/usage/usage-skeleton"
import { agentStatusKey } from "@/hooks/agents/use-agent-status"
import { agentUsageKey } from "@/hooks/agents/use-agent-usage"
import { useTokenUsage } from "@/hooks/usage/use-token-usage"
import { useUsageDialog } from "@/hooks/usage/use-usage-dialog"
import {
  loadPreferences,
  metrics,
  periods,
  savePreferences,
  selectMetric,
  selectPeriod,
} from "@/lib/usage/preferences"

/** Opens local usage over the current workspace. */
export function UsageDialog() {
  const { isOpen, close } = useUsageDialog()
  const [preferences, setPreferences] = useState(loadPreferences)
  useEffect(() => savePreferences(preferences), [preferences])

  const { period, metric, hidden } = preferences
  const limits = metric === "limits"
  const tokenUsage = useTokenUsage(period, isOpen && !limits)
  const client = useQueryClient()
  const limitFetching = useIsFetching({ queryKey: agentUsageKey() })
  const statusFetching = useIsFetching({ queryKey: agentStatusKey() })
  const fetching = limits
    ? limitFetching + statusFetching > 0
    : tokenUsage.isFetching

  function refresh(): void {
    if (limits) {
      void client.invalidateQueries({ queryKey: agentStatusKey() })
      void client.invalidateQueries({ queryKey: agentUsageKey() })
    } else {
      void tokenUsage.refetch()
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        className="flex h-[min(42rem,calc(100svh-4rem))] max-w-[min(60rem,calc(100vw-4rem))] flex-col gap-0 overflow-hidden rounded-2xl bg-background p-0 text-base sm:max-w-[min(60rem,calc(100vw-4rem))]"
        initialFocus="content"
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-8 pt-8 pb-4">
          <div>
            <DialogTitle className="text-xl">Usage</DialogTitle>
            <DialogDescription className="sr-only">
              Local agent token usage, estimated API costs, and plan limits.
            </DialogDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 pr-3">
            <UsageProviderFilter
              hidden={hidden}
              limits={limits}
              onChange={(next) =>
                setPreferences({ ...preferences, hidden: next })
              }
            />
            {!limits && (
              <ToggleGroup
                aria-label="Usage period"
                deselectable={false}
                onValueChange={([value]) =>
                  setPreferences({
                    ...preferences,
                    period: selectPeriod(value, period),
                  })
                }
                size="sm"
                spacing={0}
                value={[period]}
                variant="outline"
              >
                {Object.entries(periods).map(([value, label]) => (
                  <ToggleGroupItem key={value} value={value}>
                    {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
            <ToggleGroup
              aria-label="Usage metric"
              deselectable={false}
              onValueChange={([value]) =>
                setPreferences({
                  ...preferences,
                  metric: selectMetric(value, metric),
                })
              }
              size="sm"
              spacing={0}
              value={[metric]}
              variant="outline"
            >
              {Object.entries(metrics).map(([value, label]) => (
                <ToggleGroupItem key={value} value={value}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label="Refresh usage"
                    disabled={fetching}
                    onClick={refresh}
                    size="icon-sm"
                    variant="outline"
                  />
                }
              >
                <RefreshCw
                  className={cn(fetching && "motion-safe:animate-spin")}
                />
              </TooltipTrigger>
              <TooltipContent>Refresh usage</TooltipContent>
            </Tooltip>
          </div>
        </header>
        <div className="min-h-0 flex-1 scroll-fade overflow-y-auto overscroll-contain px-8 pt-5 pb-8 scheme-light dark:scheme-dark">
          {limits ? (
            <UsageLimits hidden={hidden} />
          ) : (
            <>
              {tokenUsage.isError && (
                <p className="mb-4 text-sm text-muted-foreground" role="status">
                  {tokenUsage.data
                    ? "Couldn’t refresh usage. Showing the last results."
                    : "Couldn’t read local usage. Use Refresh usage to try again."}
                </p>
              )}
              {tokenUsage.data && (
                <UsageOverview
                  hidden={hidden}
                  hourly={period === "24h"}
                  metric={metric}
                  report={tokenUsage.data}
                />
              )}
              {tokenUsage.isPending && <UsageSkeleton />}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
