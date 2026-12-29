import { AgentIcon } from "@/components/agent-icon"
import { listAgents } from "@/lib/skills/describe"
import type { AgentId } from "@/models/chat"

interface Props {
  agents: readonly AgentId[]
}

/** The marks of the agents that have a skill. */
export function AgentMarks({ agents }: Props) {
  if (!agents.length) return null
  const names = listAgents(agents)
  return (
    <span className="flex shrink-0 gap-1" title={names}>
      {agents.map((id) => (
        <AgentIcon agent={id} className="size-3.5" key={id} />
      ))}
      <span className="sr-only">In {names}</span>
    </span>
  )
}
