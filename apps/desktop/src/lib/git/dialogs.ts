import { create } from "zustand"

/** A chat's checkout, for the git dialogs. */
export type GitTarget = {
  chatId: string
  /** Where the agent works, which git commits and pushes in. */
  checkout: string
  /** The project's folder, whose pull requests are read again after. */
  folder: string
}

export type GitDialog = GitTarget & {
  kind: "commit" | "push" | "pullRequest" | "defaultBranch" | "publish"
}

type GitDialogState = {
  /** The one open, or `undefined` while none is. */
  dialog: GitDialog | undefined
  /** Goes up every time one opens, so each starts over. */
  visit: number
}

/**
 * The git dialogs, open from anywhere. They live
 * outside the workspace card, which a popover unmounts when it closes.
 */
export const useGitDialog = create<GitDialogState>()(() => ({
  dialog: undefined,
  visit: 0,
}))

/** Opens one of the git dialogs for a chat's checkout. */
export function openGitDialog(dialog: GitDialog): void {
  useGitDialog.setState(({ visit }) => ({ dialog, visit: visit + 1 }))
}

/** Closes whichever git dialog is open. */
export function closeGitDialog(): void {
  useGitDialog.setState({ dialog: undefined })
}
