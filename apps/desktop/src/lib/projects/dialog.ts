import { create } from "zustand"

import type { ListedProject } from "@/models/project"

type Target =
  | { kind: "create" }
  | { kind: "edit"; project: ListedProject }
  | { kind: "remove"; project: ListedProject }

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
