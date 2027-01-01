import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { sharedStorage } from "@/lib/host/shared-storage"
import type { Access, ChatModel } from "@/models/chat"

const MAX_FOLDERS = 20
export const DEFAULT_BRANCH_PREFIX = "rcode/"
export const DEFAULT_SETTLE_DAYS = 7

export type FollowUps = "steer" | "queue"

export type SidebarChats = "projects" | "list"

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
  /** Where new worktrees go. Without one, a folder of rcode's own. */
  worktreesFolder?: string
  setWorktreesFolder: (folder: string | undefined) => void
  /**
   * Where new chats start: the project's checkout, or a new worktree. Missing
   * until chosen, so a project's `rcode.json` can say.
   */
  newChatsIn?: "checkout" | "worktree"
  setNewChatsIn: (newChatsIn: Preferences["newChatsIn"]) => void
  /** Whether a new worktree starts from the remote's latest commit. */
  worktreesFromRemote: boolean
  setWorktreesFromRemote: (fromRemote: boolean) => void
  /** What the branches rcode names start with. Missing until chosen. */
  worktreeBranchPrefix?: string
  setWorktreeBranchPrefix: (prefix: string | undefined) => void
  /** The quiet days after which a chat settles, or `null` for never. */
  settleAfterDays: number | null
  setSettleAfterDays: (days: number | null) => void
  /** Whether a chat settles once its pull requests are merged or closed. */
  settleOnMerge: boolean
  setSettleOnMerge: (settles: boolean) => void
  /**
   * Whether old steps of replies are deleted once the history is large. Off
   * unless chosen, since it can't be undone.
   */
  deleteOldSteps: boolean
  setDeleteOldSteps: (deletes: boolean) => void
  /** Whether the computer stays awake while agents work. */
  keepAwake: boolean
  setKeepAwake: (keepAwake: boolean) => void
  /** Whether agents can use simulators and emulators. */
  agentsUseDevices: boolean
  setAgentsUseDevices: (usesDevices: boolean) => void
  /** Whether a chat is told when its pull request gets merge conflicts. */
  resolveConflicts: boolean
  setResolveConflicts: (resolves: boolean) => void
  /** What the person wants review guides to dwell on, skip or put first. */
  reviewGuideInstructions: string
  setReviewGuideInstructions: (instructions: string) => void
  /** Whether the cat sits on the composer. */
  showCat: boolean
  setShowCat: (showCat: boolean) => void
  /** How the sidebar lists the chats: in one list, or under their projects. */
  sidebarChats: SidebarChats
  setSidebarChats: (sidebarChats: SidebarChats) => void
  /** The issue trackers offered to the person's other computers. */
  trackers: Record<string, unknown>
  /** Whether a page an agent opens shows over its chat. */
  showBrowser: boolean
  setShowBrowser: (showBrowser: boolean) => void
  /** Where pages and devices open: beside the chat, or in a tab. The last
   * place one was moved to. */
  browserIn: "panel" | "tab"
  devicesIn: "panel" | "tab"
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

/** Brings what an earlier version of rcode saved up to date. */
export function migratePreferences(
  persisted: unknown,
  version: number
): Partial<Preferences> {
  const state = { ...(persisted as Partial<Preferences> | null) }
  // Version 1 starred model ids, which can't show a model on their own.
  if (version < 2) state.favoriteModels = []
  // Earlier versions kept the default of then, which nobody had to choose.
  if (version < 4) delete state.newChatsIn
  // Until version 5 the defaults were kept as if chosen, which would hide
  // what a project's rcode.json says.
  if (version < 5) {
    if (state.newChatsIn === "checkout") delete state.newChatsIn
    if (state.worktreeBranchPrefix === DEFAULT_BRANCH_PREFIX) {
      delete state.worktreeBranchPrefix
    }
  }
  // Version 5 kept listing by project, the default of then, as if chosen.
  if (version < 6 && state.sidebarChats === "projects") {
    delete state.sidebarChats
  }
  return state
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
      worktreesFromRemote: false,
      settleAfterDays: DEFAULT_SETTLE_DAYS,
      settleOnMerge: true,
      deleteOldSteps: false,
      keepAwake: true,
      agentsUseDevices: true,
      resolveConflicts: true,
      reviewGuideInstructions: "",
      showCat: true,
      sidebarChats: "list",
      trackers: {},
      showBrowser: true,
      browserIn: "panel",
      devicesIn: "panel",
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
      setWorktreesFolder: (worktreesFolder) => set({ worktreesFolder }),
      setNewChatsIn: (newChatsIn) => set({ newChatsIn }),
      setWorktreesFromRemote: (worktreesFromRemote) =>
        set({ worktreesFromRemote }),
      setWorktreeBranchPrefix: (worktreeBranchPrefix) =>
        set({ worktreeBranchPrefix }),
      setSettleAfterDays: (settleAfterDays) => set({ settleAfterDays }),
      setSettleOnMerge: (settleOnMerge) => set({ settleOnMerge }),
      setDeleteOldSteps: (deleteOldSteps) => set({ deleteOldSteps }),
      setKeepAwake: (keepAwake) => set({ keepAwake }),
      setAgentsUseDevices: (agentsUseDevices) => set({ agentsUseDevices }),
      setResolveConflicts: (resolveConflicts) => set({ resolveConflicts }),
      setReviewGuideInstructions: (reviewGuideInstructions) =>
        set({ reviewGuideInstructions }),
      setShowCat: (showCat) => set({ showCat }),
      setSidebarChats: (sidebarChats) => set({ sidebarChats }),
      setShowBrowser: (showBrowser) => set({ showBrowser }),
    }),
    {
      name: "rcode-preferences",
      storage: createJSONStorage(() => sharedStorage),
      version: 6,
      migrate: migratePreferences,
    }
  )
)
