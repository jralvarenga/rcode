import { create } from "zustand"

const FROM_KEY = "rcode.devices.from"

/** The tab is still there after a restart, so what it's from is too. */
function readFrom(): string | undefined {
  try {
    return localStorage.getItem(FROM_KEY) ?? undefined
  } catch {
    return undefined
  }
}

/**
 * Keeps the selected device when moving between a chat panel and the Devices
 * tab. A chat whose agent opened one shows that one.
 */
export const useDeviceSelection = create<{
  selection?: string
  byChat: Record<string, string>
  select: (selection: string, chatId?: string) => void
  selectFor: (chatId: string, selection: string) => void
  /** The chat whose panel showed the devices last, which their tab is from. */
  chatId?: string
  comeFrom: (chatId: string) => void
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
  chatId: readFrom(),
  comeFrom: (chatId) => {
    set({ chatId })
    try {
      localStorage.setItem(FROM_KEY, chatId)
    } catch {
      // The tab just doesn't say where it's from after a restart then.
    }
  },
}))
