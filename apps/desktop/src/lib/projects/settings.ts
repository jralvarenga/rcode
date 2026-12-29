import {
  DEFAULT_BRANCH_PREFIX,
  DEFAULT_SETTLE_DAYS,
  type FollowUps,
  usePreferences,
} from "@/lib/chat/preferences"
import {
  type ProjectFileState,
  useProjectFiles,
} from "@/lib/projects/project-file"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import type { Access, ChatModel } from "@/models/chat"
import type { Project } from "@/models/project"
import type { ProjectFile } from "@/models/project-file"
import type {
  ProjectSettingKey,
  ProjectSettings,
  SettingSource,
} from "@/models/project-settings"

/** The settings a project's chats use, once every source is looked at. */
export type ResolvedSettings = {
  /** Missing when nothing chose one: the last model used then. */
  newChatDefault: { model: ChatModel; effort?: string } | undefined
  access: Access
  newChatsIn: "checkout" | "worktree"
  worktreeBranchPrefix: string
  worktreesFromRemote: boolean
  settleAfterDays: number | null
  settleOnMerge: boolean
  resolveConflicts: boolean
  followUps: FollowUps
}

/** This computer's settings. A missing one wasn't chosen. */
export type ComputerSettings = {
  [K in ProjectSettingKey]?: ResolvedSettings[K]
}

export const builtInSettings: ResolvedSettings = {
  newChatDefault: undefined,
  access: "ask",
  newChatsIn: "checkout",
  worktreeBranchPrefix: DEFAULT_BRANCH_PREFIX,
  worktreesFromRemote: false,
  settleAfterDays: DEFAULT_SETTLE_DAYS,
  settleOnMerge: true,
  resolveConflicts: true,
  followUps: "steer",
}

/** The settings `rcode.json` can give, by the key it writes them with. */
const fromFile: {
  [K in ProjectSettingKey]?: (
    file: ProjectFile
  ) => ResolvedSettings[K] | undefined
} = {
  newChatsIn: (file) => file.newChatsIn,
  worktreeBranchPrefix: (file) => file.branchPrefix,
}

/** Whether `rcode.json` can give a setting. */
export function isFileSetting(key: ProjectSettingKey): boolean {
  return fromFile[key] !== undefined
}

interface Sources {
  /** What the project changes. */
  overrides: ProjectSettings | undefined
  computer: ComputerSettings
  /** Its `rcode.json`, when it has one that could be read. */
  file: ProjectFile | undefined
}

export interface Resolved {
  values: ResolvedSettings
  sources: Record<ProjectSettingKey, SettingSource>
}

/**
 * The one place a project's settings are worked out (FR-PR-6), in T3 Code's
 * order: the project's own, then this computer's when it has one, then
 * `rcode.json`, then rcode's default.
 */
export function resolveSettings({
  overrides,
  computer,
  file,
}: Sources): Resolved {
  const values: Record<string, unknown> = {}
  const sources: Record<string, SettingSource> = {}
  for (const key of Object.keys(builtInSettings) as ProjectSettingKey[]) {
    const own = overrides?.[key]
    const mine = computer[key]
    const theirs = file && fromFile[key]?.(file)
    const [value, source]: [unknown, SettingSource] =
      own !== undefined
        ? [own, "project"]
        : mine !== undefined
          ? [mine, "computer"]
          : theirs !== undefined
            ? [theirs, "file"]
            : [builtInSettings[key], "default"]
    values[key] = value
    sources[key] = source
  }
  return {
    values: values as ResolvedSettings,
    sources: sources as Resolved["sources"],
  }
}

/** This computer's settings out of its preferences. */
export function computerSettings(
  preferences: ReturnType<typeof usePreferences.getState>
): ComputerSettings {
  const {
    newChatDefault,
    access,
    newChatsIn,
    worktreeBranchPrefix,
    worktreesFromRemote,
    settleAfterDays,
    settleOnMerge,
    resolveConflicts,
    followUps,
  } = preferences
  return {
    newChatDefault,
    access,
    newChatsIn,
    worktreeBranchPrefix,
    worktreesFromRemote,
    settleAfterDays,
    settleOnMerge,
    resolveConflicts,
    followUps,
  }
}

/** What a project's `rcode.json` gives, when it was read. */
export function usableFile(
  state: ProjectFileState | undefined
): ProjectFile | undefined {
  return state?.status === "read" ? state.file : undefined
}

/** Resolves the settings of one project, or this computer's without one. */
export function resolveFor(
  project: Pick<Project, "folders" | "settings"> | undefined
): Resolved {
  const root = project?.folders[0]
  return resolveSettings({
    overrides: project?.settings,
    computer: computerSettings(usePreferences.getState()),
    file: root ? usableFile(useProjectFiles.getState().files[root]) : undefined,
  })
}

/**
 * The settings for whatever works in a folder: its project's, or this
 * computer's for a folder that isn't one. Outside React, so the engine and
 * agents' tools get the same answer as the window.
 */
export function settingsFor(folder: string | undefined): ResolvedSettings {
  const { projects } = useProjectStore.getState()
  return resolveFor(findProject(projects, folder)).values
}
