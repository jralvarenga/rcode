import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@repo/ui/components/chart"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { TextMorph } from "torph/react"
import { providerPresentation } from "@/lib/usage/aggregate"
import { formatBucket, formatUsage } from "@/lib/usage/format"
import { chartAnimationMs } from "@/lib/usage/motion"
import type { UsageMetric } from "@/lib/usage/preferences"
import type { TranscriptProvider } from "@/models/usage/report"

interface Props {
  points: Array<{ bucket: string } & Record<TranscriptProvider, number>>
  providers: TranscriptProvider[]
  metric: UsageMetric
  hourly: boolean
}

/** Displays the selected usage metric as stacked provider bars in time order. */
export function UsageChart({ points, providers, metric, hourly }: Props) {
  const isReduced = useReducedMotion()
  const label = `${hourly ? "Hourly" : "Daily"} ${metric === "cost" ? "cost" : "processed tokens"}`
  // Another period has other bars: sliding the old ones into them reads as noise, so it fades in anew.
  const period = `${points[0]?.bucket}-${points.length}`

  return (
    <section className="min-w-0">
      <h2 className="mb-3 text-sm font-medium">
        <TextMorph>{label}</TextMorph>
      </h2>
      <motion.div
        animate={{ opacity: 1 }}
        initial={isReduced ? false : { opacity: 0 }}
        key={period}
        transition={{ duration: 0.25 }}
      >
        <Bars
          label={label}
          metric={metric}
          points={points}
          providers={providers}
        />
      </motion.div>
    </section>
  )
}

interface BarsProps {
  points: Props["points"]
  providers: TranscriptProvider[]
  metric: UsageMetric
  label: string
}

/** The bars of one period, still at first and resizing in place after. */
function Bars({ points, providers, metric, label }: BarsProps) {
  const isReduced = useReducedMotion()
  // Recharts grows bars from zero when they first draw: only changes animate.
  const [isDrawn, setIsDrawn] = useState(false)
  useEffect(() => setIsDrawn(true), [])

  return (
    <ChartContainer className="h-48 w-full" config={providerPresentation}>
      <BarChart
        accessibilityLayer
        aria-label={label}
        data={points}
        margin={{ right: 4 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          axisLine={false}
          dataKey="bucket"
          minTickGap={24}
          tickFormatter={(bucket: string) => formatBucket(bucket)}
          tickLine={false}
        />
        <YAxis
          axisLine={false}
          tickFormatter={(value: number) => formatUsage(value, metric)}
          tickLine={false}
          width={56}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(bucket) =>
                typeof bucket === "string" ? formatBucket(bucket, true) : null
              }
              formatter={(value, name, item) => (
                <>
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="text-muted-foreground">{String(name)}</span>
                  <span className="ml-auto font-mono tabular-nums">
                    {formatUsage(
                      typeof value === "number" ? value : null,
                      metric
                    )}
                  </span>
                </>
              )}
            />
          }
        />
        {providers.map((provider) => (
          <Bar
            dataKey={provider}
            fill={`var(--color-${provider})`}
            animationDuration={chartAnimationMs}
            animationEasing="ease-out"
            // Same period, new metric or filter: bars resize from their last heights.
            isAnimationActive={isDrawn && !isReduced}
            key={provider}
            maxBarSize={42}
            name={providerPresentation[provider].label}
            stackId="usage"
          />
        ))}
      </BarChart>
    </ChartContainer>
  )
}
