import type { ImportableSession } from "@/models/agents/session-import"
import type { AgentId } from "@/models/chat"

/** Names a conversation across providers. */
export function sessionKey({ agent, id }: ImportableSession): string {
  return `${agent}:${id}`
}

/** Keeps those of an agent whose title, folder or branch have every word. */
export function filterSessions(
  sessions: readonly ImportableSession[],
  query: string,
  agent?: AgentId
): ImportableSession[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return sessions.filter((session) => {
    if (agent && session.agent !== agent) return false
    const { title, folder, branch } = session
    const text = `${title ?? ""} ${folder} ${branch ?? ""}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}
