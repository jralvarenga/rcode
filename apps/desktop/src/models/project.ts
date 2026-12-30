import { z } from "zod"

import type { ListedChat } from "@/models/chat"

export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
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
      })
    )
    .optional(),
  createdAt: z.number(),
})

export type Project = z.infer<typeof projectSchema>

/** A project as the sidebar lists it, with its chats. */
export type ListedProject = Project & {
  recentChats: ListedChat[]
  /** The ones put away as done, the latest first. */
  settledChats: ListedChat[]
  /** False for a folder that has chats but was never added as a project. */
  isSaved: boolean
}
