import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { sharedStorage } from "@/lib/host/shared-storage"

/** Shared, since a session can go on in another page than the one it began in,
 * which has to know whether its servers changed since (FR-RM-2). */
export const useMcpRevision = create<{ revision: number }>()(
  persist(() => ({ revision: 0 }), {
    name: "rcode-mcp-revision",
    storage: createJSONStorage(() => sharedStorage),
  })
)

/** Goes up when an agent has to start again to get the MCP servers it should. */
export function mcpRevision(): number {
  return useMcpRevision.getState().revision
}

/** Has every chat's agent start again with its next message. */
export function noteMcpChange(): void {
  useMcpRevision.setState(({ revision }) => ({ revision: revision + 1 }))
}
