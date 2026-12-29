import { create } from "zustand"

type SnoozeDialogState = {
  /** The chat to snooze, or `undefined` while it's closed. */
  chatId: string | undefined
  /** Goes up every time it opens, so each starts over. */
  visit: number
}

/** The dialog that snoozes a chat until a time the person picks. */
export const useSnoozeDialog = create<SnoozeDialogState>()(() => ({
  chatId: undefined,
  visit: 0,
}))

/** Opens the dialog for a chat. */
export function openSnoozeDialog(chatId: string): void {
  useSnoozeDialog.setState(({ visit }) => ({ chatId, visit: visit + 1 }))
}

/** Closes the dialog. */
export function closeSnoozeDialog(): void {
  useSnoozeDialog.setState({ chatId: undefined })
}
