import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { Access, ChatModel } from "@/models/chat"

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
  /** What new chats let agents do. */
  access: Access
  /** What a message does while the agent works: stop it, or wait for it. */
  followUps: FollowUps
  /** Whether the composer offers what to write next after a reply. */
  suggestions: boolean
  /** The app folders open in. Without one, the first editor installed. */
  editor?: string
  setEditor: (editor: string) => void
  /** The configured starting model and effort for new chats. */
  newChatDefault?: { model: ChatModel; effort?: string }
  setNewChatDefault: (choice: Preferences["newChatDefault"]) => void
  /**
   * Starred models, in the order they were starred. Whole models, so they
   * stay listed while their provider loads or is signed out.
   */
  favoriteModels: ChatModel[]
  toggleFavoriteModel: (model: ChatModel) => void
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
  setSuggestions: (suggestions: boolean) => void
}

/** Choices that carry over to the next chat, kept on this computer. */
export const usePreferences = create<Preferences>()(
  persist(
    (set) => ({
      folders: [],
      folder: undefined,
      access: "ask",
      followUps: "steer",
      suggestions: true,
      collapsed: [],
      favoriteModels: [],
      toggleFavoriteModel: (model) =>
        set(({ favoriteModels }) => ({
          favoriteModels: favoriteModels.some(({ id }) => id === model.id)
            ? favoriteModels.filter(({ id }) => id !== model.id)
            : [...favoriteModels, model],
        })),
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
      setEditor: (editor) => set({ editor }),
      setNewChatDefault: (newChatDefault) => set({ newChatDefault }),
      setAccess: (access) => set({ access }),
      setFollowUps: (followUps) => set({ followUps }),
      setSuggestions: (suggestions) => set({ suggestions }),
    }),
    {
      name: "rcode-preferences",
      version: 2,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<Preferences>
        // Version 1 starred model ids, which can't show a model on their own.
        if (version < 2) return { ...state, favoriteModels: [] }
        return state
      },
    }
  )
)
