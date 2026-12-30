import { z } from "zod"

/** What T3 Code's apps ask of a checkout, and what git answers in rcode. */

const cwd = z.string().min(1).max(4096)
const ref = z.string().trim().min(1).max(500)
const path = z.string().min(1).max(4096)

export const cwdInputSchema = z.object({ cwd })

export const statusInputSchema = z.object({
  cwd,
  includeRemote: z.boolean().optional(),
  omitWorkingTreeFiles: z.boolean().optional(),
})

export const refreshStatusInputSchema = z.object({
  cwd,
  localOnly: z.boolean().optional(),
  omitResult: z.boolean().optional(),
})

export const listRefsInputSchema = z.object({
  cwd,
  query: z.string().max(4096).optional(),
  cursor: z.number().int().nonnegative().optional(),
  includeMatchingRemoteRefs: z.boolean().optional(),
  refKind: z.enum(["all", "local", "remote"]).optional(),
  limit: z.number().int().min(1).max(200).optional(),
})

export type ListRefsInput = z.infer<typeof listRefsInputSchema>

export const switchRefInputSchema = z.object({ cwd, refName: ref })

export const createRefInputSchema = z.object({
  cwd,
  refName: ref,
  switchRef: z.boolean().optional(),
})

export const createWorktreeInputSchema = z.object({
  cwd,
  refName: ref,
  newRefName: ref.optional(),
  baseRefName: ref.optional(),
  startFromOrigin: z.boolean().optional(),
})

export const removeWorktreeInputSchema = z.object({
  cwd,
  path,
  force: z.boolean().optional(),
})

export const pullRequestInputSchema = z.object({
  cwd,
  reference: z.string().trim().min(1).max(500),
})

export const preparePullRequestInputSchema = pullRequestInputSchema.extend({
  mode: z.enum(["local", "worktree"]),
  threadId: z.string().optional(),
})

const stackedActionSchema = z.enum([
  "commit",
  "push",
  "create_pr",
  "commit_push",
  "commit_push_pr",
])

export type StackedAction = z.infer<typeof stackedActionSchema>

export const stackedActionInputSchema = z.object({
  /** Apps put the checkout's path in it, so it can be longer than one. */
  actionId: z.string().min(1).max(10_000),
  cwd,
  action: stackedActionSchema,
  commitMessage: z.string().trim().min(1).max(10_000).optional(),
  featureBranch: z.boolean().optional(),
  expectedBranch: ref.optional(),
  filePaths: z.array(path).min(1).max(20_000).optional(),
  threadId: z.string().optional(),
})

export type StackedActionInput = z.infer<typeof stackedActionInputSchema>

const sourceKindSchema = z.enum(["working-tree", "branch-range", "commit"])
const changeTypeSchema = z.enum([
  "change",
  "rename-pure",
  "rename-changed",
  "new",
  "deleted",
])
const reviewFileSchema = z.object({
  path,
  previousPath: path.nullable(),
  sourceKind: sourceKindSchema,
})

export const reviewInputSchema = z.object({
  cwd,
  baseRef: ref.optional(),
  mergeBase: z
    .string()
    .regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64}|HEAD)$/)
    .optional(),
  commitSha: z
    .string()
    .regex(/^[0-9a-f]{4,64}$/i)
    .optional(),
  ignoreWhitespace: z.boolean().optional(),
  sourceKind: z.enum(["working-tree", "branch-range"]).optional(),
  metadataOnly: z.boolean().optional(),
  file: reviewFileSchema.optional(),
})

export type ReviewInput = z.infer<typeof reviewInputSchema>

export const reviewCommitsInputSchema = z.object({
  cwd,
  baseRef: ref.optional(),
})

export const reviewFileInputSchema = z.object({
  cwd,
  sourceKind: sourceKindSchema,
  changeType: changeTypeSchema,
  baseRef: ref.nullable(),
  headRef: ref.nullable(),
  oldPath: path,
  newPath: path,
})

const count = z.number().int().nonnegative()

/** How a checkout stands, or `null` where there is no repository. */
export const checkoutStatusSchema = z
  .object({
    root: z.string(),
    /** `null` when it isn't on a branch. */
    branch: z.string().nullable(),
    headSha: z.string().nullable(),
    isDefault: z.boolean(),
    hasRemote: z.boolean(),
    files: z.array(
      z.object({ path: z.string(), insertions: count, deletions: count })
    ),
    insertions: count,
    deletions: count,
    hasUpstream: z.boolean(),
    ahead: count,
    behind: count,
    aheadOfDefault: count.nullable(),
  })
  .nullable()

export type CheckoutStatus = NonNullable<z.infer<typeof checkoutStatusSchema>>

const checkoutRefSchema = z.object({
  name: z.string(),
  isRemote: z.boolean(),
  /** The remote's name, in front of the branch's. */
  remote: z.string().nullable(),
  upstream: z.string().nullable(),
  isCurrent: z.boolean(),
  isDefault: z.boolean(),
  worktree: z.string().nullable(),
})

export type CheckoutRef = z.infer<typeof checkoutRefSchema>

export const checkoutRefsSchema = z
  .object({
    isRoot: z.boolean(),
    hasRemote: z.boolean(),
    refs: z.array(checkoutRefSchema),
  })
  .nullable()

export const pulledSchema = z.object({
  isUpToDate: z.boolean(),
  branch: z.string(),
  upstream: z.string().nullable(),
})

export const commitContextSchema = z
  .object({ summary: z.string(), patch: z.string() })
  .nullable()

export const committedSchema = z.object({
  sha: z.string(),
  subject: z.string(),
})

export const pushedSchema = z.object({
  isUpToDate: z.boolean(),
  branch: z.string(),
  upstream: z.string(),
  isNewUpstream: z.boolean(),
})

export const pullRequestContextSchema = z.object({
  /** The branch it goes into, as its remote names it. */
  base: z.string(),
  commits: z.string(),
  summary: z.string(),
  patch: z.string(),
})

export const reviewSourcesSchema = z.array(
  z.object({
    kind: sourceKindSchema,
    /** The commit, for one commit's changes. */
    commit: z.string().nullable(),
    subject: z.string().nullable(),
    base: z.string().nullable(),
    head: z.string().nullable(),
    mergeBase: z.string().nullable(),
    diff: z.string(),
    hash: z.string(),
    isCut: z.boolean(),
    files: z.array(
      z.object({
        path: z.string(),
        previousPath: z.string().nullable(),
        change: changeTypeSchema,
        additions: count,
        deletions: count,
      })
    ),
  })
)

export type ReviewSource = z.infer<typeof reviewSourcesSchema>[number]

export const reviewCommitsSchema = z.object({
  commits: z.array(
    z.object({
      sha: z.string(),
      subject: z.string(),
      committedAt: z.string(),
    })
  ),
  isCut: z.boolean(),
})

export const reviewContentsSchema = z.object({
  before: z.string(),
  after: z.string(),
})
