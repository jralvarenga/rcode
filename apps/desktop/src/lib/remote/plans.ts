import type { ChatTurn } from "@/models/chat"

/** The plans agents write, as T3 Code's apps show them. */

export type PlanStatus = "draft" | "active" | "completed" | "superseded"

/** How T3 Code names a plan an agent wrote. */
export function remotePlanId(turnId: string, partId: string): string {
  return `proposed:${turnId}:${partId}`
}

/**
 * How each plan of a chat stands: written while it streams, then waiting to be
 * done until a message that isn't a plan follows it, or another plan does.
 */
export function planStatuses(
  turns: readonly ChatTurn[]
): Map<string, PlanStatus> {
  const statuses = new Map<string, PlanStatus>()
  let waiting: string[] = []
  for (const turn of turns) {
    // A message that isn't for planning acts on the plans before it.
    if (turn.prompt && turn.prompt.mode !== "plan") {
      for (const id of waiting) statuses.set(id, "completed")
      waiting = []
    }
    for (const part of turn.parts) {
      if (part.type !== "planDocument") continue
      const id = remotePlanId(turn.id, part.id)
      for (const before of waiting) statuses.set(before, "superseded")
      const isWriting = turn.status === "running" && !part.endedAt
      statuses.set(id, isWriting ? "draft" : "active")
      waiting = [id]
    }
  }
  return statuses
}

/** Whether a chat has a plan that waits to be done. */
export function hasActionablePlan(turns: readonly ChatTurn[]): boolean {
  for (const status of planStatuses(turns).values()) {
    if (status === "active") return true
  }
  return false
}
