import { z } from "zod"

import type { ListedChat } from "@/models/chat"
import { projectSettingsSchema } from "@/models/project-settings"

export const projectColors = [
  "gray",
  "green",
  "teal",
  "blue",
  "violet",
  "pink",
  "orange",
  "amber",
  "red",
] as const

export type ProjectColor = (typeof projectColors)[number]

export const projectIconSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("symbol"),
    /** An id from the icon list. One it no longer has shows the default. */
    name: z.string(),
    color: z.enum(projectColors).catch("gray"),
  }),
  // The image itself, so it stays when the project's file moves.
  z.object({ kind: z.literal("image"), url: z.string().startsWith("data:") }),
])

export type ProjectIcon = z.infer<typeof projectIconSchema>

export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: projectIconSchema,
  /** Where its chats work. A new chat starts in the first one. */
  folders: z.array(z.string()),
  /** The Markdown file that describes it, when it isn't `PROJECT.md`. */
  description: z.string().optional(),
  scripts: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        command: z.string(),
        /** Whether it sets up each new worktree, like installing packages. */
        runsInWorktrees: z.boolean().optional(),
        /** Came with the synced settings, and doesn't run until it's allowed. */
        isPending: z.boolean().optional(),
        /** The ids it had before it was synced, which workflows can still use. */
        formerIds: z.array(z.string()).optional(),
        /** Its name in `rcode.json`, when it was imported from there. */
        fromFile: z.string().optional(),
      })
    )
    .optional(),
  /** What it changes of this computer's settings (FR-PR-6). */
  settings: projectSettingsSchema.optional().catch(undefined),
  /** False when it stays out of the synced settings (FR-UI-3). */
  isSynced: z.boolean().optional(),
  createdAt: z.number(),
})

export type Project = z.infer<typeof projectSchema>

/** A project as the sidebar lists it, with its chats. */
export type ListedProject = Project & {
  recentChats: ListedChat[]
  /** The ones put away as done, the latest first. */
  settledChats: ListedChat[]
  /** The ones snoozed, the first to come back first. */
  snoozedChats: ListedChat[]
  /** False for a folder that has chats but was never added as a project. */
  isSaved: boolean
}
