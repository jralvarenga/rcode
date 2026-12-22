import { Badge } from "@repo/ui/components/badge"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card"
import { Separator } from "@repo/ui/components/separator"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Fragment } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { UsageLimitRow } from "@/components/usage/usage-limit-row"
import type { AgentProvider } from "@/lib/agents/providers"
import { limitName } from "@/lib/agents/usage"
import type { UsageLimit } from "@/models/agents/usage"

interface Props {
  provider: AgentProvider
  /** The plan the CLI reports for its account, such as "pro". */
  plan: string | null
  /** `undefined` while they're read. */
  limits: UsageLimit[] | undefined
  isError: boolean
  now: number
}

/** One signed-in agent's plan windows, each with its use and pace. */
export function UsageLimitCard({
  provider,
  plan,
  limits,
  isError,
  now,
}: Props) {
  return (
    <Card className="gap-4 shadow-none" size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <AgentIcon agent={provider.id} className="size-4" />
          {provider.cli}
        </CardTitle>
        {plan && (
          <CardAction>
            {/* A flex badge ignores `first-letter`, so the plan is capitalized here. */}
            <Badge variant="secondary">
              {plan.charAt(0).toUpperCase() + plan.slice(1)}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isError ? (
          <p className="text-sm text-muted-foreground">
            Couldn’t read its limits. Refresh to try again.
          </p>
        ) : !limits ? (
          <Skeleton
            aria-label="Reading plan limits"
            className="h-16 w-full"
            role="status"
          />
        ) : limits.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This account has no plan limits.
          </p>
        ) : (
          limits.map((limit, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the CLI can return multiple limits with the same label
            <Fragment key={`${limitName(limit)}-${index}`}>
              {index > 0 && <Separator />}
              <UsageLimitRow limit={limit} now={now} />
            </Fragment>
          ))
        )}
      </CardContent>
    </Card>
  )
}
