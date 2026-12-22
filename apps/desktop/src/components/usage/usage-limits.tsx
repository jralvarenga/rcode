import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"

import { UsageLimitCard } from "@/components/usage/usage-limit-card"
import { useAgentStatuses } from "@/hooks/agents/use-agent-status"
import { agentProviders } from "@/lib/agents/providers"
import type { AgentId } from "@/models/chat"

interface Props {
  hidden: AgentId[]
}

/** Lists limits only for signed-in providers in the current filter. */
export function UsageLimits({ hidden }: Props) {
  const statuses = useAgentStatuses()
  const shown = agentProviders.flatMap((provider, index) =>
    hidden.includes(provider.id) ? [] : [{ provider, status: statuses[index] }]
  )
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
  const signedIn = shown.filter(
    ({ status }) => status?.data?.auth === "signedIn"
  )
  const unknown = shown.some(
    ({ status }) => status?.isError || status?.data?.auth === "unknown"
  )

  return (
    <section
      aria-label="Plan limits"
      className="grid grid-cols-2 items-start gap-4"
    >
      {signedIn.map(({ provider }) => (
        <UsageLimitCard key={provider.id} provider={provider} />
      ))}
      {pending && (
        <Skeleton
          aria-label="Checking provider sign-in"
          className="h-28 w-full"
        />
      )}
      {!pending && signedIn.length === 0 && (
        <p className="col-span-2 text-sm text-muted-foreground">
          {unknown
            ? "No signed-in providers could be confirmed."
            : "No selected provider is signed in."}
        </p>
      )}
    </section>
  )
}
