import { create } from "zustand"

type MoveDialogState = {
  /** The chat to move to another project, or `undefined` while it's closed. */
  chatId: string | undefined
  /** Goes up every time it opens, so each starts over. */
  visit: number
}

/** The dialog that moves a chat to another project, open from anywhere. */
export const useMoveDialog = create<MoveDialogState>()(() => ({
  chatId: undefined,
  visit: 0,
}))

export function openMoveProjectDialog(chatId: string): void {
  useMoveDialog.setState(({ visit }) => ({ chatId, visit: visit + 1 }))
}

export function closeMoveProjectDialog(): void {
  useMoveDialog.setState({ chatId: undefined })
}
