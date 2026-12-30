import { create } from "zustand"

/** The chat whose guest link the dialog shows. */
export type ShareTarget = { id: string; title: string }

type ShareDialogState = {
  /** `undefined` while it's closed. */
  chat: ShareTarget | undefined
}

/** The dialog that shares a chat with a guest, open from anywhere. */
export const useShareDialog = create<ShareDialogState>()(() => ({
  chat: undefined,
}))

/** Opens the share dialog for a chat. */
export function openShareDialog(chat: ShareTarget): void {
  useShareDialog.setState({ chat: { id: chat.id, title: chat.title } })
}

/** Closes the share dialog. */
export function closeShareDialog(): void {
  useShareDialog.setState({ chat: undefined })
}
