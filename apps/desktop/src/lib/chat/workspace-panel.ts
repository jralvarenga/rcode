import { create } from "zustand"

export type WorkspaceView =
  "details" | "changes" | "devices" | "browser" | "plan" | "file"

type OpenedFile = { path: string; line?: number }

type WorkspacePanel = {
  selection?: {
    scope: string
    view: WorkspaceView | "closed"
    /** Which plan, for the `plan` view. */
    planId?: string
    /** Which file, for the `file` view. Without one it lists them. */
    file?: OpenedFile
  }
  /** How much of the chat's width the browser takes. */
  browserShare: number
  select: (
    scope: string,
    view: WorkspaceView | "closed",
    planId?: string
  ) => void
  /** Shows a file beside its chat, or the list to find one. */
  openFile: (scope: string, file?: OpenedFile) => void
  /** The chats whose agent opened a device the person hasn't put away. */
  withDevice: readonly string[]
  /**
   * Shows the devices of a chat, now or once it's open. It leaves the panel of
   * another chat alone, and what the person is reading in this one.
   */
  showDevice: (scope: string) => void
}

export const useWorkspacePanel = create<WorkspacePanel>((set) => ({
  browserShare: 0.5,
  withDevice: [],
  select: (scope, view, planId) =>
    set(({ withDevice }) => ({
      selection: { scope, view, planId },
      withDevice: withDevice.filter((other) => other !== scope),
    })),
  openFile: (scope, file) =>
    set(({ withDevice }) => ({
      selection: { scope, view: "file", file },
      withDevice: withDevice.filter((other) => other !== scope),
    })),
  showDevice: (scope) =>
    set(({ selection, withDevice }) => {
      const isHere = selection?.scope === scope
      const isReading =
        isHere && ["changes", "plan", "file"].includes(selection.view)
      if (isReading || withDevice.includes(scope)) return {}
      return {
        selection: isHere ? undefined : selection,
        withDevice: [...withDevice, scope],
      }
    }),
}))
