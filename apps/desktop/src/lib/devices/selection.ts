import { create } from "zustand"

export type Platform = "ios" | "android"

const FROM_KEY = "rcode.devices.from"

/** The tab is still there after a restart, so what it's from is too. */
function readFrom(): string | undefined {
  try {
    return localStorage.getItem(FROM_KEY) ?? undefined
  } catch {
    return undefined
  }
}

/** Keep the selected device when moving between a chat panel and the Devices tab. */
export const useDeviceSelection = create<{
  selection?: string
  select: (selection: string) => void
  /** The chat whose panel showed the devices last, which their tab is from. */
  chatId?: string
  comeFrom: (chatId: string) => void
}>((set) => ({
  select: (selection) => set({ selection }),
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
