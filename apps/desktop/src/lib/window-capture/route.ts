type Destination = { chatId: string; isNew: boolean }

/** Choose the draft before native capture starts. A pop-out shares the same store. */
export function captureDestination(
  draftId: string,
  routeChatId?: string,
  workingChatId?: string | null
): Destination {
  const chatId = workingChatId ?? routeChatId
  return chatId ? { chatId, isNew: false } : { chatId: draftId, isNew: true }
}
