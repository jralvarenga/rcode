import { create } from "zustand"

import type { ListedChat } from "@/models/chat"

export type MoveDialogState = {
  /** The chat to move, or `undefined` while it's closed. */
  chat: Pick<ListedChat, "id" | "title" | "activity"> | undefined
}

/** The dialog that has a chat go on on another computer, open from anywhere. */
export const useMoveDialog = create<MoveDialogState>()(() => ({
  chat: undefined,
}))

export function openMoveDialog(chat: MoveDialogState["chat"]): void {
  useMoveDialog.setState({ chat })
}

export function closeMoveDialog(): void {
  useMoveDialog.setState({ chat: undefined })
}
