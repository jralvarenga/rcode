import { z } from "zod"
import { hostIdSchema } from "@/models/accounts/connection"
import { attachesSchema } from "@/models/comment"

/** Where it lives. Lists kept before other hosts were read are GitHub's. */
export const pullRequestHostSchema = hostIdSchema.default("github")

export const pullRequestStateSchema = z.enum([
  "open",
  "draft",
  "merged",
  "closed",
])

/**
 * Whether it merges without conflicts: `mergeable`, `conflicting`, or
 * `unknown` while GitHub works it out. Lists kept before it was read have none.
 */
export const mergeableSchema = z.string().toLowerCase().nullable().default(null)

export const personSchema = z.object({
  /** The handle or name people know it by. */
  login: z.string(),
  /**
   * What a change names this person by when it isn't `login`: a Bitbucket
   * uuid, an Origin user or group id. `null` on GitHub and GitLab.
   */
  id: z
    .string()
    .nullish()
    .transform((id) => id ?? null),
  avatarUrl: z.string().nullable(),
  isBot: z.boolean().optional(),
})

export const labelSchema = z.object({ name: z.string(), color: z.string() })

/** Who can review or be assigned, and the repository's labels. */
export const pullRequestChoicesSchema = z.object({
  people: z.array(personSchema),
  labels: z.array(labelSchema),
})

export const pullRequestSummarySchema = z.object({
  host: pullRequestHostSchema,
  number: z.number(),
  title: z.string(),
  url: z.string(),
  state: pullRequestStateSchema,
  repository: z.string(),
  author: personSchema.nullable(),
  /** `null` in a list kept without them, to save room. */
  body: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  mergedAt: z.coerce.date().nullable(),
  closedAt: z.coerce.date().nullable(),
  /** `null` when the host's list doesn't say. */
  additions: z.number().nullable(),
  deletions: z.number().nullable(),
  changedFiles: z.number().nullable(),
  baseRef: z.string(),
  headRef: z.string(),
  headSha: z.string(),
  isFork: z.boolean(),
  reviewDecision: z.string().nullable(),
  mergeable: mergeableSchema,
  checks: z.enum(["passing", "failing", "pending"]).nullable(),
})

export const pullRequestInboxSchema = z.object({
  /** The account's, as `account_status` reports it. */
  login: z.string(),
  /** A short sentence when the lists can't be complete. */
  notice: z
    .string()
    .nullish()
    .transform((notice) => notice ?? null),
  review: z.array(pullRequestSummarySchema),
  mine: z.array(pullRequestSummarySchema),
  assigned: z.array(pullRequestSummarySchema),
  watching: z.array(pullRequestSummarySchema),
  closed: z.array(pullRequestSummarySchema),
})

export const checkStatusSchema = z.enum([
  "queued",
  "running",
  "passed",
  "failed",
  "skipped",
  "cancelled",
])

export const pullRequestCheckSchema = z.object({
  name: z.string(),
  workflow: z.string().nullable(),
  status: checkStatusSchema,
  url: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  /** Whether the base branch asks for it before a merge. */
  isRequired: z.boolean(),
  /** Whether rcode can read its log and run it again. */
  hasLog: z.boolean().optional(),
})

export const threadCommentSchema = z.object({
  id: z.string(),
  person: personSchema.nullable(),
  body: z.string(),
  at: z.string(),
})

export const reviewThreadSchema = z.object({
  id: z.string(),
  path: z.string(),
  line: z.number().nullable(),
  side: z.enum(["additions", "deletions"]),
  resolved: z.boolean(),
  outdated: z.boolean(),
  /** Whether this account may answer it, and resolve it or take that back. */
  canReply: z.boolean().default(false),
  canResolve: z.boolean().default(false),
  commentCount: z.number().optional(),
  comments: z.array(threadCommentSchema),
})

export const mergeMethodSchema = z.enum(["merge", "squash", "rebase"])

/** What the host can do at all. Permissions are the `can…` fields. */
export const pullRequestSupportsSchema = z.object({
  labels: z.boolean(),
  assignees: z.boolean(),
  reviewers: z.boolean(),
  drafts: z.boolean(),
  reopen: z.boolean(),
  approve: z.boolean(),
  requestChanges: z.boolean(),
  comment: z.boolean(),
  /** Asking cubic for another review, GitHub only. */
  cubic: z.boolean(),
  /** Whether line comments go with the review, or each before it. */
  lineComments: z.enum(["together", "apart"]).default("together"),
  /** Whether one can be about several lines. */
  lineRanges: z.boolean().default(true),
  /** Reading failed checks' logs, and running checks again. */
  checkLogs: z.boolean().default(false),
  rerun: z.boolean().default(false),
  /** Merging on its own once the rules are met. */
  autoMerge: z.boolean().default(false),
  /** Whether the host keeps viewed files. rcode keeps them where it doesn't. */
  viewedFiles: z.boolean().default(false),
})

/** Everything, as GitHub could always do it. */
const githubSupports = {
  labels: true,
  assignees: true,
  reviewers: true,
  drafts: true,
  reopen: true,
  approve: true,
  requestChanges: true,
  comment: true,
  cubic: true,
  lineComments: "together" as const,
  lineRanges: true,
  checkLogs: true,
  rerun: true,
  autoMerge: true,
  viewedFiles: true,
}

export const pullRequestDetailSchema = z.object({
  host: pullRequestHostSchema,
  supports: pullRequestSupportsSchema.default(githubSupports),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  state: pullRequestStateSchema,
  body: z.string(),
  repository: z.string(),
  author: personSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  mergedAt: z.coerce.date().nullable(),
  closedAt: z.coerce.date().nullable(),
  /** `null` when the host doesn't count lines. */
  additions: z.number().nullable(),
  deletions: z.number().nullable(),
  changedFiles: z.number(),
  baseRef: z.string(),
  headRef: z.string(),
  headSha: z.string(),
  reviewDecision: z.string().nullable(),
  mergeable: mergeableSchema,
  merging: z.object({
    /** The merge state: `clean`, `unstable`, `blocked`, `behind`, `dirty`… */
    status: z.string(),
    /** The ways the repository allows. */
    methods: z.array(mergeMethodSchema),
    defaultMethod: mergeMethodSchema.nullable(),
    requiredApprovals: z.number(),
    canMerge: z.boolean(),
    /** Whether this account may merge past the branch's rules. */
    canBypass: z.boolean(),
    /** The merge the host makes once the rules are met, when it's on. */
    autoMerge: z
      .object({
        method: mergeMethodSchema.nullable(),
        by: personSchema.nullable(),
        at: z.coerce.date().nullable(),
      })
      .nullish()
      .transform((auto) => auto ?? null),
    /** Whether this account may turn it on, and off. */
    canAutoMerge: z.boolean().default(false),
    canCancelAutoMerge: z.boolean().default(false),
  }),
  commitCount: z.number(),
  commits: z.array(
    z.object({
      sha: z.string(),
      headline: z.string(),
      at: z.coerce.date(),
      author: personSchema,
    })
  ),
  checks: z.array(pullRequestCheckSchema),
  reviewers: z.array(
    z.object({
      person: personSchema,
      state: z.string(),
      /** Who is in it, when it's a team, and how many more it has. */
      members: z.array(personSchema),
      moreMembers: z.number(),
    })
  ),
  timeline: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["comment", "review"]),
      person: personSchema.nullable(),
      state: z.string().nullable(),
      body: z.string(),
      at: z.coerce.date(),
    })
  ),
  threads: z.array(reviewThreadSchema),
  files: z.array(
    z.object({
      path: z.string(),
      additions: z.number(),
      deletions: z.number(),
      change: z.string(),
      /**
       * Whether this account viewed it, where the host keeps that:
       * `dismissed` when it changed since.
       */
      viewed: z.enum(["viewed", "unviewed", "dismissed"]).nullish(),
    })
  ),
  labels: z.array(labelSchema),
  assignees: z.array(personSchema),
  trunk: z.string().nullable(),
  stackedOn: z
    .object({
      number: z.number(),
      title: z.string(),
      url: z.string(),
      state: pullRequestStateSchema,
    })
    .nullable(),
  /** Whether this account may comment, and which files with it. */
  canComment: z.boolean().default(false),
  attaches: attachesSchema.default("nothing"),
  /** Whether this account may change the description. */
  canEdit: z.boolean(),
  /** Whether it may close it, or reopen it once it's closed. */
  canClose: z.boolean(),
  canReopen: z.boolean(),
  /** Whether it may change reviewers, labels and assignees. */
  canManage: z.boolean(),
  /** Whether this account opened it. GitHub only lets it comment then. */
  isMine: z.boolean(),
  /** Whether it may run its checks again. */
  canRerun: z.boolean().default(false),
})

/** A check's log, cut to what says why it failed. Never kept. */
export const checkLogSchema = z.object({
  name: z.string(),
  url: z.string().nullable(),
  failedSteps: z.array(z.string()),
  log: z.string().nullable(),
  /** Whether lines were left out. */
  isCut: z.boolean(),
  /** Why there's no log, or what to know about it. */
  detail: z.string().nullable(),
})

/**
 * A line of the diff, by its number in each version of the file. One that is
 * only in one has the number the next line has in the other.
 */
export type LinePosition = {
  kind: "context" | "added" | "removed"
  old: number
  new: number
}

/** A comment on lines, as the host gets it. */
export type SentLineComment = {
  path: string
  oldPath?: string
  body: string
  /** The first line, when there are several. */
  start?: LinePosition
  end: LinePosition
}

/**
 * What rcode can change on the host, one at a time and only when asked. A
 * person is named by `person.id ?? person.login`.
 */
export type PullRequestChange =
  | { kind: "body"; body: string; expected: string }
  | { kind: "label"; name: string; add: boolean }
  | { kind: "assignee"; login: string; add: boolean }
  | { kind: "reviewer"; login: string; add: boolean }
  | { kind: "askCubic" }
  | {
      kind: "review"
      verdict: Verdict
      body: string
      commit: string
      /** Only where the host takes them together with the review. */
      comments: SentLineComment[]
    }
  /** Says something about all of it, open or not. */
  | { kind: "comment"; body: string }
  | { kind: "lineComment"; comment: SentLineComment; commit: string }
  | { kind: "reply"; thread: string; body: string }
  | { kind: "resolve"; thread: string; on: boolean }
  | { kind: "draft"; on: boolean }
  | { kind: "close"; on: boolean }
  | { kind: "merge"; method: MergeMethod; commit: string; bypass: boolean }
  /** Runs the failed checks again, or the one named. `supports.rerun`. */
  | { kind: "rerun"; check?: string }
  /** On for the head the person saw, or off. `supports.autoMerge`. */
  | { kind: "autoMerge"; on: true; method: MergeMethod; commit: string }
  | { kind: "autoMerge"; on: false }
  /** Where the host keeps viewed files, `supports.viewedFiles`. */
  | { kind: "viewed"; path: string; on: boolean }

export type MergeMethod = z.infer<typeof mergeMethodSchema>

export type Verdict = "approve" | "comment" | "requestChanges"

export type PullRequestSupports = z.infer<typeof pullRequestSupportsSchema>
export type PullRequestChoices = z.infer<typeof pullRequestChoicesSchema>
export type Person = z.infer<typeof personSchema>
export type PullRequestSummary = z.infer<typeof pullRequestSummarySchema>
/** What shows while the rest is read: what the list knows about it. */
export type PullRequestPreview = Omit<
  PullRequestSummary,
  "checks" | "isFork" | "reviewDecision"
>
export type PullRequestInbox = z.infer<typeof pullRequestInboxSchema>
export type PullRequestCheck = z.infer<typeof pullRequestCheckSchema>
export type CheckLog = z.infer<typeof checkLogSchema>
export type ReviewThread = z.infer<typeof reviewThreadSchema>
export type PullRequestDetail = z.infer<typeof pullRequestDetailSchema>
export type ChangedFile = PullRequestDetail["files"][number]
