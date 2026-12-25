import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"

import type { AgentModels } from "@/hooks/agents/use-agent-models"
import { useSettings } from "@/hooks/use-settings"
import { agentNames } from "@/lib/chat/options"

interface Props {
  /** The providers the current filter covers. */
  agents: AgentModels[]
  /** Whether the search or favorites hid models that do exist. */
  isFiltered: boolean
  /** Whether it shows the favorites, and there are none. */
  hasNoFavorites: boolean
}

/** Says why the model list is empty, and links to the fix when there is one. */
export function ModelPickerEmpty({
  agents,
  isFiltered,
  hasNoFavorites,
}: Props) {
  const { open } = useSettings()

  if (hasNoFavorites) {
    return (
      <p className="px-4 py-6 text-center text-sm text-muted-foreground">
        Star a model to keep it here.
      </p>
    )
  }

  if (agents.some(({ state }) => state === "loading")) {
    return (
      <div role="status" className="flex flex-col gap-1.5 p-1.5">
        <span className="sr-only">Loading models</span>
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-5 w-3/5" />
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-3 px-4 py-6 text-center text-sm text-muted-foreground">
      <p>{isFiltered ? "No models match." : describeEmpty(agents)}</p>
      {isFiltered ? null : (
        <Button size="sm" variant="outline" onClick={() => open("providers")}>
          Open provider settings
        </Button>
      )}
    </div>
  )
}

const listFormat = new Intl.ListFormat("en")

function describeEmpty(agents: AgentModels[]): string {
  const [agent, ...others] = agents
  const failed = agents.filter(({ state }) => state === "failed")
  if (others.length > 0 && failed.length > 0) {
    const names = failed.map(({ id }) => agentNames[id])
    return `The models of ${listFormat.format(names)} aren’t available right now.`
  }
  if (!agent || others.length > 0) {
    return "Connect a provider to choose from its models."
  }
  const name = agentNames[agent.id]
  if (agent.state === "notInstalled") {
    return `Install ${name} to choose from its models.`
  }
  if (agent.state === "signedOut") {
    return `Sign in to ${name} to choose from its models.`
  }
  return `The models of ${name} aren’t available right now.`
}
