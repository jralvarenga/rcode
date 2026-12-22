import { Skeleton } from "@repo/ui/components/skeleton"
import { useQueries } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { Info } from "lucide-react"
import { useEffect, useState } from "react"

import { UsageLimitCard } from "@/components/usage/usage-limit-card"
import { useAgentStatuses } from "@/hooks/agents/use-agent-status"
import { agentUsageOptions } from "@/hooks/agents/use-agent-usage"
import { agentProviders } from "@/lib/agents/providers"
import { listNames } from "@/lib/usage/limits"
import type { AgentId } from "@/models/chat"

const MINUTE_MS = 60_000

interface Props {
  hidden: AgentId[]
}

/**
 * Plan limits of the signed-in agents in the filter, one card each. Agents
 * whose CLI doesn't report limits share one line below, not an empty card.
 */
export function UsageLimits({ hidden }: Props) {
  const statuses = useAgentStatuses()
  const shown = agentProviders.flatMap((provider, index) =>
    hidden.includes(provider.id) ? [] : [{ provider, status: statuses[index] }]
  )
  const signedIn = shown.filter(
    ({ status }) => status?.data?.auth === "signedIn"
  )
  const usages = useQueries({
    queries: signedIn.map(({ provider }) => agentUsageOptions(provider.id)),
  })
  // Pace and "Resets in" move with the clock.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS)
    return () => clearInterval(timer)
  }, [])

  if (!isTauri())
    return (
      <p className="text-sm text-muted-foreground">
        Plan limits are available in the desktop app.
      </p>
    )
  if (shown.length === 0)
    return (
      <p className="text-sm text-muted-foreground">No providers selected.</p>
    )

  const pending = shown.some(({ status }) => status?.isPending)
  const reporting = signedIn.flatMap(({ provider, status }, index) => {
    const usage = usages[index]
    return usage?.data === null
      ? []
      : [{ provider, plan: status?.data?.account?.plan ?? null, usage }]
  })
  const silent = signedIn
    .filter((_, index) => usages[index]?.data === null)
    .map(({ provider }) => provider.cli)
  const unknown = shown.some(
    ({ status }) => status?.isError || status?.data?.auth === "unknown"
  )

  return (
    <section aria-label="Plan limits" className="flex flex-col gap-4">
      <div className="grid grid-cols-2 items-start gap-4">
        {reporting.map(({ provider, plan, usage }) => (
          <UsageLimitCard
            isError={usage?.isError ?? false}
            key={provider.id}
            limits={usage?.data ?? undefined}
            now={now}
            plan={plan}
            provider={provider}
          />
        ))}
        {pending && (
          <Skeleton
            aria-label="Checking provider sign-in"
            className="h-44 w-full rounded-xl"
          />
        )}
      </div>
      {!pending && signedIn.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {unknown
            ? "No signed-in providers could be confirmed."
            : "No selected provider is signed in."}
        </p>
      )}
      {silent.length > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Info aria-hidden="true" className="size-3.5 shrink-0" />
          {listNames(silent)} {silent.length === 1 ? "doesn’t" : "don’t"} report
          plan limits.
        </p>
      )}
    </section>
  )
}
