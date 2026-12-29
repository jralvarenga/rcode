import { create } from "zustand"

export type WorkspaceView =
  "details" | "changes" | "devices" | "browser" | "plan"

export const useWorkspacePanel = create<{
  selection?: {
    scope: string
    view: WorkspaceView | "closed"
    /** Which plan, for the `plan` view. */
    planId?: string
  }
  /** How much of the chat's width the browser takes. */
  browserShare: number
  select: (
    scope: string,
    view: WorkspaceView | "closed",
    planId?: string
  ) => void
}>((set) => ({
  browserShare: 0.5,
  select: (scope, view, planId) => set({ selection: { scope, view, planId } }),
}))
