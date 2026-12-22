import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { ChatModel } from "@/models/chat"

const MAX_FOLDERS = 20

type Preferences = {
  /** Folders opened before, the latest first. */
  folders: string[]
  /** Where a new chat starts. */
  folder: string | undefined
  /** Whether new chats let agents edit. Full access is never remembered. */
  access: "ask" | "edits"
  /** The model and effort of the last message sent. */
  model?: ChatModel
  effort?: string
  /** Where new projects and clones go. */
  projectsFolder?: string
  /** The projects and sections closed in the sidebar. */
  collapsed: string[]
  setCollapsed: (id: string, isCollapsed: boolean) => void
  chooseFolder: (folder: string | undefined) => void
  chooseProjectsFolder: (folder: string) => void
  rememberModel: (model: ChatModel, effort: string | undefined) => void
  setAccess: (access: Preferences["access"]) => void
}

/** Choices that carry over to the next chat, kept on this computer. */
export const usePreferences = create<Preferences>()(
  persist(
    (set) => ({
      folders: [],
      folder: undefined,
      access: "ask",
      collapsed: [],
      setCollapsed: (id, isCollapsed) =>
        set(({ collapsed }) => {
          const others = collapsed.filter((other) => other !== id)
          return { collapsed: isCollapsed ? [...others, id] : others }
        }),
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
      chooseProjectsFolder: (projectsFolder) => set({ projectsFolder }),
      rememberModel: (model, effort) => set({ model, effort }),
      setAccess: (access) => set({ access }),
    }),
    { name: "rcode-preferences", version: 1 }
  )
)
