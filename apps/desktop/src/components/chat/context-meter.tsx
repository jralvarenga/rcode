import { cn } from "@repo/ui/lib/utils"

import {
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

interface Props {
  /** Missing until an agent session reports it. */
  context: ContextUsage | undefined
}

/** How full the context window is, split by what fills it. */
export function ContextMeter({ context }: Props) {
  const percent = context ? contextPercent(context) : 0
  const segments = context?.segments.filter(({ tokens }) => tokens > 0) ?? []

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">Context</p>
      <div className="flex items-baseline justify-between gap-3">
        {context ? (
          <>
            <span className={usageTextClass[usageLevel(percent)]}>
              {Math.round(percent)}% used
            </span>
            <span className="text-muted-foreground tabular-nums">
              {formatTokens(context.usedTokens)} /{" "}
              {formatTokens(context.maxTokens)}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">No session yet</span>
        )}
      </div>
      <div
        aria-label={
          context
            ? segments
                .map(({ label, tokens }) => `${label}: ${formatTokens(tokens)}`)
                .join(", ") || "Context is empty"
            : "Context use isn’t known yet"
        }
        className="flex h-1.5 gap-px overflow-hidden rounded-full bg-muted"
        role="img"
      >
        {segments.map(({ label, tokens }, index) => (
          <div
            className={cn(
              "h-full shrink-0",
              segmentColors[index] ?? "bg-muted-foreground/60"
            )}
            key={label}
            style={{ width: `${(tokens / (context?.maxTokens ?? 1)) * 100}%` }}
            title={`${label}: ${formatTokens(tokens)}`}
          />
        ))}
      </div>
    </div>
  )
}
