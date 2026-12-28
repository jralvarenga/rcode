import { create } from "zustand"

export type WorkspaceView = "details" | "changes" | "devices" | "plan" | "side"

export const useWorkspacePanel = create<{
  selection?: {
    scope: string
    view: WorkspaceView | "closed"
    /** Which plan, for the `plan` view. */
    planId?: string
  }
  select: (
    scope: string,
    view: WorkspaceView | "closed",
    planId?: string
  ) => void
}>((set) => ({
  select: (scope, view, planId) => set({ selection: { scope, view, planId } }),
}))
