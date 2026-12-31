import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { sharedStorage } from "@/lib/host/shared-storage"
import type { AgentId } from "@/models/chat"

type Revisions = Partial<Record<AgentId, number>>

/** Shared, since a session can go on in another page than the one it began in,
 * which has to know whether its keys changed since (FR-RM-2). */
export const useKeyRevisions = create<{ revisions: Revisions }>()(
  persist(() => ({ revisions: {} }), {
    name: "rcode-key-revisions",
    storage: createJSONStorage(() => sharedStorage),
  })
)

/** Goes up when a provider's CLI has to start again to use its API keys. */
export function keyRevision(agent: AgentId): number {
  return useKeyRevisions.getState().revisions[agent] ?? 0
}

/** Has every chat with this agent start it again with its next message. */
export function noteKeyChange(agent: AgentId): void {
  useKeyRevisions.setState(({ revisions }) => ({
    revisions: { ...revisions, [agent]: (revisions[agent] ?? 0) + 1 },
  }))
}
