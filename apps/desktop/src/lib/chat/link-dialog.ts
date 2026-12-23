import { create } from "zustand"

import type { ListedChat } from "@/models/chat"

type LinkDialogState = {
  /** The chat to link a pull request to, or `undefined` while it's closed. */
  chat: Pick<ListedChat, "id" | "folder"> | undefined
  /** Goes up every time it opens, so each starts over. */
  visit: number
}

/** The dialog that links a pull request to a chat, open from anywhere. */
export const useLinkDialog = create<LinkDialogState>()(() => ({
  chat: undefined,
  visit: 0,
}))

export function openLinkDialog(chat: LinkDialogState["chat"]): void {
  useLinkDialog.setState(({ visit }) => ({ chat, visit: visit + 1 }))
}

export function closeLinkDialog(): void {
  useLinkDialog.setState({ chat: undefined })
}
