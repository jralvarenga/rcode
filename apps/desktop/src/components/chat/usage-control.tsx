import { Button } from "@repo/ui/components/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@repo/ui/components/hover-card"
import { Separator } from "@repo/ui/components/separator"

import { ContextMeter } from "@/components/chat/context-meter"
import { UsageMeter } from "@/components/chat/usage-meter"
import { UsageRing } from "@/components/chat/usage-ring"
import { useAgentUsage } from "@/hooks/agents/use-agent-usage"
import {
  clampPercent,
  contextPercent,
  limitName,
  resetText,
} from "@/lib/agents/usage"
import { agentNames } from "@/lib/chat/options"
import type { ContextUsage } from "@/models/agents/usage"
import type { ChatModel } from "@/models/chat"

interface Props {
  model: ChatModel | undefined
  /** Missing until an agent session reports it. */
  context?: ContextUsage
}

/**
 * The context window and the plan limits of the chosen agent. The ring shows
 * whichever is closest to full, since that one stops the work first.
 */
export function UsageControl({ model, context }: Props) {
  const usage = useAgentUsage(model?.agent)
  const limits = usage.data ?? []
  const contextUsed = context ? contextPercent(context) : 0
  const highest = Math.max(
    contextUsed,
    ...limits.map(({ usedPercent }) => clampPercent(usedPercent))
  )

  /** Explains why there are no limits to show. */
  function limitsNotice(): string {
    if (!model) return "Choose a model to see its limits."
    const agent = agentNames[model.agent]
    if (usage.isError)
      return `The limits of ${agent} aren’t available right now.`
    if (usage.data === null) return `${agent} doesn’t report its limits.`
    if (usage.data) return "This account has no plan limits."
    return "Reading limits…"
  }

  return (
    <HoverCard closeDelay={100} delay={10}>
      <HoverCardTrigger
        aria-label={`Context and usage limits: ${Math.round(highest)}% used`}
        render={
          <Button
            className="size-6 shrink-0 cursor-default rounded-full"
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <UsageRing percent={highest} />
      </HoverCardTrigger>
      <HoverCardContent
        align="end"
        className="flex w-72 flex-col gap-3 rounded-xl"
        side="top"
        sideOffset={8}
      >
        <ContextMeter context={context} />
        <Separator />
        {limits.length > 0 ? (
          limits.map((limit, index) => (
            <UsageMeter
              detail={limit.resetsAt ? resetText(limit.resetsAt) : undefined}
              // biome-ignore lint/suspicious/noArrayIndexKey: two limits can share a name
              key={`${index}-${limitName(limit)}`}
              label={limitName(limit)}
              percent={clampPercent(limit.usedPercent)}
            />
          ))
        ) : (
          <p className="text-muted-foreground">{limitsNotice()}</p>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
