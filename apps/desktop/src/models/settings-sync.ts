import { z } from "zod"

import { normalizeBranchName } from "@/lib/chat/branches"
import { themeSchema } from "@/lib/theme"
import { branchName } from "@/lib/worktrees/branch-name"
import { chatModelSchema } from "@/models/history"

/**
 * What `settings.json` holds, in the order it's written. `null` means there is
 * no choice, so taking one back reaches the other computers too.
 *
 * Access is left out on purpose: whoever can write to the repository, an agent
 * included, could otherwise give agents full access to every computer. Paths
 * and MCP servers stay out as well. Projects are merged one by one, apart
 * from these (`syncedProjectSchema`).
 */
export const syncedSettingsSchema = z.object({
  theme: themeSchema,
  /** The color theme's id, which may be one a newer rcode has. */
  colorTheme: z.string().min(1).max(80),
  /**
   * The themes people made, by id. Read one by one (`listCustomThemes`), so a
   * theme from a newer rcode stays, and only `#rrggbb` colors are used.
   */
  themes: z.record(z.string(), z.unknown()),
  showCat: z.boolean(),
  followUps: z.enum(["steer", "queue"]),
  suggestions: z.boolean(),
  editor: z.string().min(1).nullable(),
  keepAwake: z.boolean(),
  settleAfterDays: z.number().int().positive().nullable(),
  settleOnMerge: z.boolean(),
  resolveConflicts: z.boolean(),
  reviewGuideInstructions: z.string().max(4000),
  newChatsIn: z.enum(["checkout", "worktree"]),
  worktreesFromRemote: z.boolean(),
  worktreeBranchPrefix: z.string().refine((prefix) => {
    const name = branchName("Fix login", prefix)
    return normalizeBranchName(name) === name
  }),
  newChatDefault: z
    .object({ model: chatModelSchema, effort: z.string().optional() })
    .nullable(),
  favoriteModels: z.array(chatModelSchema),
  /**
   * Keys chosen in Settings → Keyboard, by shortcut id and platform. Read one
   * by one (`resolveBindings`), so an id or value from a newer rcode stays.
   */
  shortcuts: z.record(z.string(), z.unknown()),
})

export type SyncedSettings = z.infer<typeof syncedSettingsSchema>

const revisionSchema = z.object({
  branch: z.string(),
  commit: z.string().nullable(),
})

/** The settings as the repository has them, and where they were read. */
export const settingsFileSchema = z.object({
  content: z.string().nullable(),
  revision: revisionSchema,
})

export type SettingsFile = z.infer<typeof settingsFileSchema>
export type SettingsRevision = z.infer<typeof revisionSchema>
