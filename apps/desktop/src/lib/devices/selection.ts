import { create } from "zustand"

/**
 * Keeps the selected device when moving between a chat panel and the Devices
 * tab. A chat whose agent opened one shows that one.
 */
export const useDeviceSelection = create<{
  selection?: string
  byChat: Record<string, string>
  select: (selection: string, chatId?: string) => void
  selectFor: (chatId: string, selection: string) => void
}>((set) => ({
  byChat: {},
  select: (selection, chatId) =>
    set(({ byChat }) => ({
      selection,
      byChat:
        chatId && byChat[chatId] ? { ...byChat, [chatId]: selection } : byChat,
    })),
  selectFor: (chatId, selection) =>
    set(({ byChat }) => ({ byChat: { ...byChat, [chatId]: selection } })),
}))
