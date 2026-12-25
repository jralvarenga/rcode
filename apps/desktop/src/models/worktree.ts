import { z } from "zod"

/** A checkout of a project's repository, as git lists it. */
export const worktreeSchema = z.object({
  /** The root of the checkout, which is what git removes. */
  path: z.string(),
  /** The project's place in it, which is where an agent works. */
  folder: z.string(),
  branch: z.string().nullable(),
  head: z.string(),
  /** The repository's own checkout, which stays. */
  isMain: z.boolean(),
  /** Whether it's the one the project's folder is in. */
  isCurrent: z.boolean(),
  isLocked: z.boolean(),
  /** Whether git lists it, but its folder is gone. */
  isMissing: z.boolean(),
  committedAt: z.number().nullable(),
  subject: z.string().nullable(),
})

export type Worktree = z.infer<typeof worktreeSchema>

/** What removing a worktree could lose. */
export const worktreeStatusSchema = z.object({
  /** Files that aren't committed. */
  changed: z.number(),
  /** Commits its base doesn't have. */
  commits: z.number(),
  base: z.string().nullable(),
})

export type WorktreeStatus = z.infer<typeof worktreeStatusSchema>
