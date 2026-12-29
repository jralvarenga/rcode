import { create } from "zustand"

export type WorkspaceView = "details" | "changes" | "devices" | "plan" | "file"

type OpenedFile = { path: string; line?: number }

export const useWorkspacePanel = create<{
  selection?: {
    scope: string
    view: WorkspaceView | "closed"
    /** Which plan, for the `plan` view. */
    planId?: string
    /** Which file, for the `file` view. Without one it lists them. */
    file?: OpenedFile
  }
  select: (
    scope: string,
    view: WorkspaceView | "closed",
    planId?: string
  ) => void
  /** Shows a file beside its chat, or the list to find one. */
  openFile: (scope: string, file?: OpenedFile) => void
}>((set) => ({
  select: (scope, view, planId) => set({ selection: { scope, view, planId } }),
  openFile: (scope, file) => set({ selection: { scope, view: "file", file } }),
}))
