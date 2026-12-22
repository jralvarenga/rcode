import { Info } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { UsageBreakdown } from "@/components/usage/usage-breakdown"
import { UsageChart } from "@/components/usage/usage-chart"
import { UsageShareBar } from "@/components/usage/usage-share-bar"
import {
  aggregateUsage,
  metricValue,
  processedTokens,
  providerPresentation,
} from "@/lib/usage/aggregate"
import { formatSessions, formatShare, formatUsage } from "@/lib/usage/format"
import type { UsageMetric } from "@/lib/usage/preferences"
import type { UsageReport } from "@/models/usage/report"

interface Props {
  report: UsageReport
  metric: UsageMetric
  hourly: boolean
  hidden: readonly string[]
}

/** Shows usage totals, provider shares, a timeline, and breakdowns. */
export function UsageOverview({ report, metric, hourly, hidden }: Props) {
  const { totals, providers, models, times, chart } = aggregateUsage(
    report,
    hidden,
    metric
  )
  if (providers.length === 0) {
    return (
      <p className="py-16 text-center text-sm text-muted-foreground">
        No activity in this window.
      </p>
    )
  }

  const { tokens, cost } = totals
  const total = metricValue(totals, metric)
  const figures = [
    {
      label: "Processed tokens",
      value: formatUsage(processedTokens(tokens), "tokens"),
    },
    { label: "Cached input", value: formatUsage(tokens.cached, "tokens") },
    { label: "Uncached input", value: formatUsage(tokens.input, "tokens") },
    { label: "Output", value: formatUsage(tokens.output, "tokens") },
    {
      label: "Cache savings",
      value: formatUsage(totals.cacheSavingsUsd, "cost"),
    },
  ]
  const mix = metric === "cost" ? cost : tokens
  const segments = [
    { label: "Uncached input", amount: mix.input, color: "var(--context-1)" },
    { label: "Cached input", amount: mix.cached, color: "var(--context-3)" },
    { label: "Cache writes", amount: mix.created, color: "var(--context-4)" },
    {
      label: "Output",
      amount: mix.output - (metric === "tokens" ? tokens.reasoning : 0),
      color: "var(--context-2)",
    },
    {
      label: "Reasoning",
      amount: metric === "tokens" ? tokens.reasoning : 0,
      color: "var(--color-question)",
    },
    {
      label: "Unallocated",
      amount: metric === "cost" ? cost.unsplit : 0,
      color: "var(--color-muted-foreground)",
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)] gap-6">
        <section
          className="flex min-w-0 flex-col gap-3"
          aria-label="Provider totals"
        >
          <div>
            <p className="text-4xl font-medium tabular-nums">
              {formatUsage(total, metric)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {formatSessions(totals.sessions.size)}
              {metric === "cost" && " · API estimate"}
            </p>
            {metric === "cost" && totals.unpriced && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
                <Info aria-hidden="true" className="mt-px size-3 shrink-0" />
                Some records have no price.
              </p>
            )}
          </div>
          {providers.map(({ provider, totals: entry }) => {
            const { label, color } = providerPresentation[provider]
            const value = metricValue(entry, metric)
            return (
              <div className="flex flex-col gap-1" key={provider}>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <AgentIcon agent={provider} className="size-4 shrink-0" />
                    <span className="truncate">{label}</span>
                  </span>
                  <span className="shrink-0 font-mono tabular-nums">
                    {formatUsage(value, metric)}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatSessions(entry.sessions.size)} ·{" "}
                  {value === null
                    ? "Unpriced"
                    : `${formatShare(value, total ?? 0)} of ${metric}`}
                </p>
              </div>
            )
          })}
        </section>
        <UsageChart
          hourly={hourly}
          metric={metric}
          points={chart}
          providers={providers.map(({ provider }) => provider)}
        />
      </div>
      <section>
        <h2 className="mb-2 text-sm font-medium">Totals</h2>
        <dl className="grid grid-cols-5 gap-2">
          {figures.map(({ label, value }) => (
            <div
              className="flex flex-col gap-1 rounded-lg bg-muted/45 px-3 py-2"
              key={label}
            >
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-mono text-sm tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <UsageShareBar metric={metric} segments={segments} />
      <UsageBreakdown hourly={hourly} models={models} times={times} />
    </div>
  )
}
