import { z } from "zod"

import { mergeableSchema } from "@/models/pull-request"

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

/** What became of the worktree of chats that settled. */
export const cleanedWorktreeSchema = z.object({
  isRemoved: z.boolean(),
  /** The branch that was checked out in it, which stays. */
  branch: z.string().nullable(),
  /** The files that aren't committed, when it was kept for them. */
  changed: z.number(),
})

export type CleanedWorktree = z.infer<typeof cleanedWorktreeSchema>

/** A branch that was checked out in a worktree and can be again. */
export const worktreeBranchSchema = z.object({
  name: z.string(),
  isCurrent: z.boolean(),
  committedAt: z.number().nullable(),
})

export type WorktreeBranch = z.infer<typeof worktreeBranchSchema>

/** An open pull request of the repository. */
export const openPullRequestSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  headRefName: z.string(),
  isDraft: z.boolean(),
  /** Whether its branch is in a fork. */
  isCrossRepository: z.boolean(),
  createdAt: z.string(),
  mergeable: mergeableSchema,
})

export type OpenPullRequest = z.infer<typeof openPullRequestSchema>

/** What to check out in a worktree. */
export type Checkout =
  | { kind: "branch"; name: string }
  | { kind: "create"; name: string }
  | { kind: "pullRequest"; number: number }
