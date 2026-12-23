import { cn } from "@repo/ui/lib/utils"

import {
  clampPercent,
  contextPercent,
  formatTokens,
  usageLevel,
  usageTextClass,
} from "@/lib/agents/usage"
import type { ContextUsage } from "@/models/agents/usage"

const segmentColors = [
  "bg-context-1",
  "bg-context-2",
  "bg-context-3",
  "bg-context-4",
]
const segmentColor = (index: number) =>
  segmentColors[index] ?? "bg-muted-foreground/60"

interface Props {
  /** Missing until an agent session reports it. */
  context: ContextUsage | undefined
  showBreakdown?: boolean
}

/** How full the context window is, split by what the agent reports. */
export function ContextMeter({ context, showBreakdown = false }: Props) {
  const usage = context && context.maxTokens > 0 ? context : undefined
  const percent = usage ? contextPercent(usage) : 0
  const tokenShare = (tokens: number) =>
    usage ? clampPercent((tokens / usage.maxTokens) * 100) : 0
  const segments = usage?.segments.filter(({ tokens }) => tokens > 0) ?? []
  const reported = segments.reduce((sum, { tokens }) => sum + tokens, 0)
  const unattributed = Math.max(0, (usage?.usedTokens ?? 0) - reported)
  const free = usage ? Math.max(0, usage.maxTokens - usage.usedTokens) : 0

  return (
    <div className="flex flex-col gap-1.5">
      {showBreakdown ? (
        <h2 className="text-sm font-medium">Context</h2>
      ) : (
        <p className="text-xs text-muted-foreground">Context</p>
      )}
      {usage ? (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <span className={usageTextClass[usageLevel(percent)]}>
              {Math.round(percent)}% used
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {formatTokens(usage.usedTokens)} / {formatTokens(usage.maxTokens)}
            </span>
          </div>
          <div
            aria-hidden="true"
            className="flex h-1.5 overflow-hidden rounded-full bg-muted"
          >
            {segments.map(({ label, tokens }, index) => (
              <div
                className={cn("h-full shrink-0", segmentColor(index))}
                key={label}
                style={{ width: `${tokenShare(tokens)}%` }}
                title={`${label}: ${formatTokens(tokens)}`}
              />
            ))}
            {unattributed > 0 && (
              <div
                className="h-full shrink-0 bg-muted-foreground/60"
                style={{ width: `${tokenShare(unattributed)}%` }}
                title={`${formatTokens(unattributed)} tokens without a breakdown`}
              />
            )}
          </div>
          {showBreakdown && (
            <dl className="mt-1 flex flex-col gap-1">
              {segments.map(({ label, tokens }, index) => (
                <ContextRow
                  key={label}
                  label={label}
                  tokens={tokens}
                  percent={tokenShare(tokens)}
                  color={segmentColor(index)}
                />
              ))}
              {unattributed > 0 && (
                <ContextRow
                  label={segments.length ? "Other context" : "Used context"}
                  tokens={unattributed}
                  percent={tokenShare(unattributed)}
                  color="bg-muted-foreground/60"
                />
              )}
              <ContextRow
                label="Free space"
                tokens={free}
                percent={tokenShare(free)}
                color="bg-muted"
              />
            </dl>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Context usage hasn’t been reported yet.
        </p>
      )}
    </div>
  )
}

function ContextRow({
  label,
  tokens,
  percent,
  color,
}: {
  label: string
  tokens: number
  percent: number
  color: string
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_3.5rem] items-start gap-2 text-xs">
      <dt className="flex min-w-0 items-baseline gap-2 text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn("size-2 shrink-0 rounded-xs", color)}
        />
        <span>{label}</span>
      </dt>
      <dd
        className="text-right font-mono tabular-nums"
        title={tokens.toLocaleString()}
      >
        {formatTokens(tokens)}
      </dd>
      <dd className="text-right font-mono text-muted-foreground tabular-nums">
        {percent.toFixed(1)}%
      </dd>
    </div>
  )
}
