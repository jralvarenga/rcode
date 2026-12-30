import { z } from "zod"

import { normalizeBranchName } from "@/lib/chat/branches"
import { branchName } from "@/lib/worktrees/branch-name"
import { accessSchema, chatModelSchema } from "@/models/history"

/** A branch prefix git takes, like `feat/`. */
export const branchPrefixSchema = z
  .string()
  .max(40)
  .refine((prefix) => {
    const name = branchName("Fix login", prefix)
    return normalizeBranchName(name) === name
  })

export const newChatsInSchema = z.enum(["checkout", "worktree"])

/**
 * What one project changes of this computer's settings (FR-PR-6). A key that
 * is missing inherits. Each one is read on its own, so a bad or newer value
 * only drops that setting.
 */
export const projectSettingsSchema = z.object({
  /** The model and effort its new chats start with. */
  newChatDefault: z
    .object({ model: chatModelSchema, effort: z.string().optional() })
    .optional()
    .catch(undefined),
  /** What its new chats let agents do. Stays on this computer. */
  access: accessSchema.optional().catch(undefined),
  newChatsIn: newChatsInSchema.optional().catch(undefined),
  worktreeBranchPrefix: branchPrefixSchema.optional().catch(undefined),
  worktreesFromRemote: z.boolean().optional().catch(undefined),
  /** `null` is never. */
  settleAfterDays: z
    .number()
    .int()
    .positive()
    .nullable()
    .optional()
    .catch(undefined),
  settleOnMerge: z.boolean().optional().catch(undefined),
  resolveConflicts: z.boolean().optional().catch(undefined),
  followUps: z.enum(["steer", "queue"]).optional().catch(undefined),
})

export type ProjectSettings = z.infer<typeof projectSettingsSchema>

export type ProjectSettingKey = keyof ProjectSettings

export const projectSettingKeys = Object.keys(
  projectSettingsSchema.shape
) as ProjectSettingKey[]

/** Never synced: anyone who can write to the repository could raise it. */
export const localProjectSettingKeys: readonly ProjectSettingKey[] = ["access"]

/** Where a project's setting comes from, the first that has one. */
export type SettingSource = "project" | "computer" | "file" | "default"
