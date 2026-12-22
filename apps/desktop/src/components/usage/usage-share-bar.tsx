import { TextMorph } from "torph/react"
import { formatShare, formatUsage } from "@/lib/usage/format"
import type { UsageMetric } from "@/lib/usage/preferences"

interface Props {
  metric: UsageMetric
  segments: Array<{ label: string; amount: number; color: string }>
}

/** Shows the composition of priced usage or token volume. */
export function UsageShareBar({ metric, segments }: Props) {
  const visible = segments.filter(({ amount }) => amount > 0)
  const total = visible.reduce((sum, { amount }) => sum + amount, 0)

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">
        <TextMorph>
          {metric === "cost" ? "Cost by type" : "Tokens by type"}
        </TextMorph>
      </h2>
      {total > 0 ? (
        <>
          {/* Every segment stays mounted, so a new period or metric resizes them instead of redrawing. */}
          <div
            aria-hidden="true"
            className="flex h-2.5 overflow-hidden rounded-full bg-muted"
          >
            {segments.map(({ label, amount, color }) => (
              <div
                className="h-full shadow-[inset_-1px_0_0_var(--color-background)] transition-[width] duration-350 ease-panel last:shadow-none motion-reduce:transition-none"
                key={label}
                style={{
                  backgroundColor: color,
                  width: `${(Math.max(amount, 0) / total) * 100}%`,
                }}
              />
            ))}
          </div>
          {/* Fixed columns: a figure that grows only uses its own cell, so the labels stay put. */}
          <ul className="grid grid-cols-3 gap-x-6 gap-y-1 text-xs text-muted-foreground">
            {visible.map(({ label, amount, color }) => (
              <li className="flex min-w-0 items-center gap-1.5" key={label}>
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span className="truncate">{label}</span>
                <span className="ml-auto flex shrink-0 items-baseline gap-1.5 tabular-nums">
                  <TextMorph className="font-mono text-foreground">
                    {formatUsage(amount, metric)}
                  </TextMorph>
                  <TextMorph>{formatShare(amount, total)}</TextMorph>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          No {metric === "cost" ? "cost" : "token"} breakdown available.
        </p>
      )}
    </section>
  )
}
