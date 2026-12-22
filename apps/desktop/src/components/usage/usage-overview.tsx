import { Info } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { TextMorph } from "torph/react"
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
import { usageEase } from "@/lib/usage/motion"
import type { UsageMetric } from "@/lib/usage/preferences"
import type { UsageReport } from "@/models/usage/report"

interface Props {
  report: UsageReport
  metric: UsageMetric
  hidden: readonly string[]
}

/** Shows usage totals, provider shares, a timeline, and breakdowns. */
export function UsageOverview({ report, metric, hidden }: Props) {
  // Read from the report, which can still be the previous period's while the next one loads.
  const hourly = report.buckets.some((bucket) => bucket.length > 10)
  const isReduced = useReducedMotion()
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
  const figures: Array<{
    label: string
    value: number | null
    unit: UsageMetric
  }> = [
    {
      label: "Processed tokens",
      value: processedTokens(tokens),
      unit: "tokens",
    },
    { label: "Cached input", value: tokens.cached, unit: "tokens" },
    { label: "Uncached input", value: tokens.input, unit: "tokens" },
    { label: "Output", value: tokens.output, unit: "tokens" },
    { label: "Cache savings", value: totals.cacheSavingsUsd, unit: "cost" },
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
            <TextMorph className="text-4xl font-medium tabular-nums">
              {formatUsage(total, metric)}
            </TextMorph>
            {/* The count goes last, so a new one never pushes the label. */}
            <p className="mt-1 text-xs text-muted-foreground">
              <TextMorph>
                {metric === "cost"
                  ? `API estimate · ${formatSessions(totals.sessions.size)}`
                  : formatSessions(totals.sessions.size)}
              </TextMorph>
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
              // Rows slide when the ranking changes instead of trading places.
              <motion.div
                className="flex flex-col gap-1"
                key={provider}
                layout={isReduced ? false : "position"}
                transition={{ duration: 0.4, ease: usageEase }}
              >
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
                  <TextMorph className="shrink-0 font-mono tabular-nums">
                    {formatUsage(value, metric)}
                  </TextMorph>
                </div>
                {/* Sessions hold the left edge and the share the right, so neither pushes the other. */}
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <TextMorph>{formatSessions(entry.sessions.size)}</TextMorph>
                  <TextMorph className="tabular-nums">
                    {value === null
                      ? "Unpriced"
                      : `${formatShare(value, total ?? 0)} of ${metric}`}
                  </TextMorph>
                </div>
              </motion.div>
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
          {figures.map(({ label, value, unit }) => (
            <div
              className="flex flex-col gap-1 rounded-lg bg-muted/45 px-3 py-2"
              key={label}
            >
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-mono text-sm tabular-nums">
                <TextMorph>{formatUsage(value, unit)}</TextMorph>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <UsageShareBar metric={metric} segments={segments} />
      <UsageBreakdown hourly={hourly} models={models} times={times} />
    </div>
  )
}
