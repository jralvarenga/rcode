import { create } from "zustand"

import type { ListedProject, Project } from "@/models/project"
import type { ProjectRemote, SyncedProject } from "@/models/synced-project"

type Target =
  | { kind: "create" }
  | { kind: "edit"; project: ListedProject }
  | { kind: "remove"; project: ListedProject }
  /** Brings what isn't here, of a whole project or of one that is. */
  | {
      kind: "fetch"
      entry: SyncedProject
      project?: Project
      /** What of the project isn't here. */
      missing?: ProjectRemote[]
    }
  | { kind: "unsync"; entry: SyncedProject }

type ProjectDialogState = {
  /** The dialog that is open, or `undefined` for none. */
  target: Target | undefined
  /** Goes up every time one opens, so each starts over. */
  visit: number
}

/** The project dialogs open from anywhere, over any page. */
export const useProjectDialog = create<ProjectDialogState>()(() => ({
  target: undefined,
  visit: 0,
}))

export function openProjectDialog(target: Target = { kind: "create" }): void {
  useProjectDialog.setState(({ visit }) => ({ target, visit: visit + 1 }))
}

export function closeProjectDialog(): void {
  useProjectDialog.setState({ target: undefined })
}
