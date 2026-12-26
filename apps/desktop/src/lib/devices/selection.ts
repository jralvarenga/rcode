import { create } from "zustand"

/** Keep the selected device when moving between a chat panel and the Devices tab. */
export const useDeviceSelection = create<{
  selection?: string
  select: (selection: string) => void
}>((set) => ({
  select: (selection) => set({ selection }),
}))
