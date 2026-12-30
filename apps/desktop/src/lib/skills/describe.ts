import { agentProviders } from "@/lib/agents/providers"
import { describeRepository } from "@/lib/settings/repository"
import type { AgentId } from "@/models/chat"
import type { Skill } from "@/models/skills"

const listFormat = new Intl.ListFormat("en")

/** Names agents in a sentence: "ChatGPT, Claude, and Gemini". */
export function listAgents(agents: readonly AgentId[]): string {
  return listFormat.format(
    agents.map(
      (id) => agentProviders.find((provider) => provider.id === id)?.name ?? id
    )
  )
}

/** Where a skill comes from: `owner/name`, with the host when it isn't GitHub. */
export function describeSource(source: string): string {
  const { name, host, hostname } = describeRepository(source)
  return host === "github" ? name : `${hostname}/${name}`
}

/** What to know about a skill, unless it's simply installed. */
export function describeSkillStatus(
  status: Skill["status"]
): string | undefined {
  switch (status) {
    case "installed":
      return undefined
    case "changed":
      return "Changed on this computer"
    case "missing":
      return "Its folder is gone"
    case "waiting":
      return "Added on another computer"
    case "updateWaiting":
      return "Updated on another computer"
  }
}
