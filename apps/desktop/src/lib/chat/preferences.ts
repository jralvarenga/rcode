import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { ChatModel } from "@/models/chat"

const MAX_FOLDERS = 20

export type FollowUps = "steer" | "queue"

/** The follow-up behavior ⌘↵ gives, the one not chosen in Settings. */
export function otherFollowUp(followUps: FollowUps): FollowUps {
  return followUps === "steer" ? "queue" : "steer"
}

type Preferences = {
  /** Folders opened before, the latest first. */
  folders: string[]
  /** Where a new chat starts. */
  folder: string | undefined
  /** Whether new chats let agents edit. Full access is never remembered. */
  access: "ask" | "edits"
  /** What a message does while the agent works: stop it, or wait for it. */
  followUps: FollowUps
  /** The configured starting model and effort for new chats. */
  newChatDefault?: { model: ChatModel; effort?: string }
  setNewChatDefault: (choice: Preferences["newChatDefault"]) => void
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
  setFollowUps: (followUps: Preferences["followUps"]) => void
}

/** Choices that carry over to the next chat, kept on this computer. */
export const usePreferences = create<Preferences>()(
  persist(
    (set) => ({
      folders: [],
      folder: undefined,
      access: "ask",
      followUps: "steer",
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
      setNewChatDefault: (newChatDefault) => set({ newChatDefault }),
      setAccess: (access) => set({ access }),
      setFollowUps: (followUps) => set({ followUps }),
    }),
    { name: "rcode-preferences", version: 1 }
  )
)
