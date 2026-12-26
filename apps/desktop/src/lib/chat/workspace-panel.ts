import { create } from "zustand"

export type WorkspaceView = "details" | "changes" | "devices"

export const useWorkspacePanel = create<{
  selection?: { scope: string; view: WorkspaceView | "closed" }
  select: (scope: string, view: WorkspaceView | "closed") => void
}>((set) => ({
  select: (scope, view) => set({ selection: { scope, view } }),
}))
