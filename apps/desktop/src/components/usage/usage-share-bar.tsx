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
        {metric === "cost" ? "Cost by type" : "Tokens by type"}
      </h2>
      {total > 0 ? (
        <>
          <div
            aria-hidden="true"
            className="flex h-2.5 gap-px overflow-hidden rounded-full bg-muted"
          >
            {visible.map(({ label, amount, color }) => (
              <div
                key={label}
                style={{
                  backgroundColor: color,
                  flexGrow: amount,
                  flexBasis: 0,
                }}
              />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {visible.map(({ label, amount, color }) => (
              <li className="flex items-center gap-1.5" key={label}>
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ backgroundColor: color }}
                />
                {label}{" "}
                <span className="font-mono text-foreground tabular-nums">
                  {formatUsage(amount, metric)}
                </span>
                <span>({formatShare(amount, total)})</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          No cost breakdown available.
        </p>
      )}
    </section>
  )
}
