import { create } from "zustand"
import { persist } from "zustand/middleware"

const MAX_FOLDERS = 20

type Preferences = {
  /** Folders opened before, the latest first. */
  folders: string[]
  /** Where a new chat starts. */
  folder: string | undefined
  /** Whether new chats let agents edit. Full access is never remembered. */
  access: "ask" | "edits"
  chooseFolder: (folder: string | undefined) => void
  setAccess: (access: Preferences["access"]) => void
}

/** Choices that carry over to the next chat, kept on this computer. */
export const usePreferences = create<Preferences>()(
  persist(
    (set) => ({
      folders: [],
      folder: undefined,
      access: "ask",
      chooseFolder: (folder) =>
        set(({ folders }) => ({
          folder,
          folders: folder
            ? [folder, ...folders.filter((other) => other !== folder)].slice(
                0,
                MAX_FOLDERS
              )
            : folders,
        })),
      setAccess: (access) => set({ access }),
    }),
    { name: "rcode-preferences", version: 1 }
  )
)
