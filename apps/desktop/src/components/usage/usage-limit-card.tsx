import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card"
import { Skeleton } from "@repo/ui/components/skeleton"

import { AgentIcon } from "@/components/agent-icon"
import { UsageMeter } from "@/components/chat/usage-meter"
import { useAgentUsage } from "@/hooks/agents/use-agent-usage"
import type { AgentProvider } from "@/lib/agents/providers"
import { clampPercent, limitName, resetText } from "@/lib/agents/usage"

interface Props {
  provider: AgentProvider
}

/** Shows the plan windows returned by one signed-in agent. */
export function UsageLimitCard({ provider }: Props) {
  const usage = useAgentUsage(provider.id)
  const limits = usage.data
  let notice = "No plan limits."
  if (usage.isError) notice = "Couldn’t read plan limits."
  else if (limits === null) notice = "This CLI doesn’t report plan limits."

  return (
    <Card className="gap-3 shadow-none" size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <AgentIcon agent={provider.id} className="size-4" />
          {provider.cli}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {usage.isPending ? (
          <Skeleton aria-label="Reading plan limits" className="h-10 w-full" />
        ) : limits?.length ? (
          limits.map((limit, index) => (
            <UsageMeter
              detail={limit.resetsAt ? resetText(limit.resetsAt) : undefined}
              // biome-ignore lint/suspicious/noArrayIndexKey: the CLI can return multiple limits with the same label
              key={`${limitName(limit)}-${index}`}
              label={limitName(limit)}
              percent={clampPercent(limit.usedPercent)}
            />
          ))
        ) : (
          <p className="text-muted-foreground">{notice}</p>
        )}
      </CardContent>
    </Card>
  )
}
