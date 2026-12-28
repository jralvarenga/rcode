import { create } from "zustand"

export type WorkspaceView = "details" | "changes" | "devices" | "plan"

type WorkspacePanel = {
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
  /** The chats whose agent opened a device the person hasn't put away. */
  withDevice: readonly string[]
  /**
   * Shows the devices of a chat, now or once it's open. It leaves the panel of
   * another chat alone, and what the person is reading in this one.
   */
  showDevice: (scope: string) => void
}

export const useWorkspacePanel = create<WorkspacePanel>((set) => ({
  withDevice: [],
  select: (scope, view, planId) =>
    set(({ withDevice }) => ({
      selection: { scope, view, planId },
      withDevice: withDevice.filter((other) => other !== scope),
    })),
  showDevice: (scope) =>
    set(({ selection, withDevice }) => {
      const isHere = selection?.scope === scope
      const isReading =
        isHere && (selection.view === "changes" || selection.view === "plan")
      if (isReading || withDevice.includes(scope)) return {}
      return {
        selection: isHere ? undefined : selection,
        withDevice: [...withDevice, scope],
      }
    }),
}))
