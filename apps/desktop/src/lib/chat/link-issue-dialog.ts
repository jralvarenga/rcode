import { create } from "zustand"

type LinkIssueState = {
  /** The chat to link an issue to, or `undefined` while it's closed. */
  chatId: string | undefined
  /** Goes up every time it opens, so each starts over. */
  visit: number
}

/** The dialog that links an issue to a chat, open from anywhere. */
export const useLinkIssueDialog = create<LinkIssueState>()(() => ({
  chatId: undefined,
  visit: 0,
}))

export function openLinkIssueDialog(chatId: string): void {
  useLinkIssueDialog.setState(({ visit }) => ({ chatId, visit: visit + 1 }))
}

export function closeLinkIssueDialog(): void {
  useLinkIssueDialog.setState({ chatId: undefined })
}
