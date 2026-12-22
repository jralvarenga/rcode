import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@repo/ui/components/chart"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import { providerPresentation } from "@/lib/usage/aggregate"
import { formatBucket, formatUsage } from "@/lib/usage/format"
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
  const label = `${hourly ? "Hourly" : "Daily"} ${metric === "cost" ? "cost" : "processed tokens"}`

  return (
    <section className="min-w-0">
      <h2 className="mb-3 text-sm font-medium">{label}</h2>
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
                    <span className="text-muted-foreground">
                      {String(name)}
                    </span>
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
              isAnimationActive={false}
              key={provider}
              maxBarSize={42}
              name={providerPresentation[provider].label}
              stackId="usage"
            />
          ))}
        </BarChart>
      </ChartContainer>
    </section>
  )
}
