import { z } from "zod"

import { themeSchema } from "@/lib/theme"
import { chatModelSchema } from "@/models/history"
import { branchPrefixSchema, newChatsInSchema } from "@/models/project-settings"

/**
 * What `settings.json` holds, in the order it's written. `null` means there is
 * no choice, so taking one back reaches the other computers too.
 *
 * Access is left out on purpose: whoever can write to the repository, an agent
 * included, could otherwise give agents full access to every computer. Paths
 * and MCP servers stay out as well, and so does deleting old steps, which
 * can't be undone and is chosen for each computer's own disk. Projects are
 * merged one by one, apart from these (`syncedProjectSchema`).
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
  sidebarChats: z.enum(["projects", "list"]),
  showBrowser: z.boolean(),
  followUps: z.enum(["steer", "queue"]),
  suggestions: z.boolean(),
  editor: z.string().min(1).nullable(),
  keepAwake: z.boolean(),
  settleAfterDays: z.number().int().positive().nullable(),
  settleOnMerge: z.boolean(),
  resolveConflicts: z.boolean(),
  reviewGuideInstructions: z.string().max(4000),
  newChatsIn: newChatsInSchema.nullable(),
  worktreesFromRemote: z.boolean(),
  worktreeBranchPrefix: branchPrefixSchema.nullable(),
  newChatDefault: z
    .object({ model: chatModelSchema, effort: z.string().optional() })
    .nullable(),
  favoriteModels: z.array(chatModelSchema),
  /**
   * Keys chosen in Settings → Keyboard, by shortcut id and platform. Read one
   * by one (`resolveBindings`), so an id or value from a newer rcode stays.
   */
  shortcuts: z.record(z.string(), z.unknown()),
  /**
   * Where 1Password keeps the keys of issue trackers the person offers to
   * their other computers, never a key. Read one by one (`offeredTracker`),
   * and only used once the person connects it there: whoever can write to the
   * repository could name another site or another secret.
   */
  trackers: z.record(z.string(), z.unknown()),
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
