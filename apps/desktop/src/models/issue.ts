import { z } from "zod"

import { shortIssueUrl } from "@/lib/issues/links"
import { attachesSchema } from "@/models/comment"
import { type VaultRef, vaultRefSchema } from "@/models/mcp"
import { pullRequestStateSchema } from "@/models/pull-request"

/** The trackers rcode reads issues from (FR-IS-1). */
export const trackerSchema = z.enum([
  "github",
  "gitlab",
  "linear",
  "jira",
  "clickup",
  "azure",
])

export const issueAccountSchema = z.object({
  tracker: trackerSchema,
  /** `github.com`, a GitLab instance, `linear.app`, a Jira site. */
  host: z.string(),
  login: z.string(),
  /** The Atlassian account a Jira key belongs to. */
  email: z.string().nullable().default(null),
  /** Where 1Password keeps its key, when it isn't one that was typed. */
  reference: vaultRefSchema.nullable().default(null),
})

export const issuePersonSchema = z.object({
  /** The name people read. */
  login: z.string(),
  /** What a change names them by, when it isn't `login`. */
  id: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  isBot: z.boolean(),
})

export const issueLabelSchema = z.object({
  name: z.string(),
  /** What a change names it by, when it isn't its name. */
  id: z.string().nullable(),
  /** Six hexadecimal digits, without `#`. */
  color: z.string().nullable(),
})

/** Where an issue stands, in its tracker's own words. */
export const issueStateSchema = z.object({
  category: z.enum(["open", "closed"]),
  name: z.string(),
  color: z.string().nullable(),
})

export const issueSummarySchema = z.object({
  tracker: trackerSchema,
  /** Which account reads it. */
  host: z.string(),
  /** Where it lives, as people say it: a repository, a team, a list. */
  place: z.string(),
  /** `12`, `ENG-12`, or a ClickUp task's id. */
  key: z.string(),
  /** Without what follows its key, as Linear's have its title. */
  url: z.string().transform(shortIssueUrl),
  title: z.string(),
  author: issuePersonSchema.nullable(),
  state: issueStateSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  closedAt: z.coerce.date().nullable(),
  assignees: z.array(issuePersonSchema),
  labels: z.array(issueLabelSchema),
  /** `null` when the tracker's list doesn't say. */
  commentCount: z.number().nullable(),
  /** 1 is urgent and 4 is low, on the trackers that have one. */
  priority: z.number().nullable(),
  /** A date (`2026-05-01`), or a date and time. */
  dueAt: z.string().nullable(),
})

export const issueInboxSchema = z.object({
  login: z.string(),
  /** A short sentence when the lists can't be complete. */
  notice: z.string().nullable(),
  assigned: z.array(issueSummarySchema),
  created: z.array(issueSummarySchema),
  involved: z.array(issueSummarySchema),
  others: z.array(issueSummarySchema),
  closed: z.array(issueSummarySchema),
})

/** GitHub's eight reactions, which GitLab and Linear have too. */
export const reactionEmojiSchema = z.enum([
  "thumbsUp",
  "thumbsDown",
  "laugh",
  "hooray",
  "confused",
  "heart",
  "rocket",
  "eyes",
])

export const issueReactionSchema = z.object({
  emoji: reactionEmojiSchema,
  count: z.number(),
  /** Whether this account is one of those who reacted. */
  isMine: z.boolean(),
})

export const issueCommentSchema = z.object({
  id: z.string(),
  person: issuePersonSchema.nullable(),
  body: z.string(),
  at: z.coerce.date(),
  /** Only the team sees it, on a Jira service desk. */
  isInternal: z.boolean(),
  reactions: z.array(issueReactionSchema),
})

/** Some of an issue's comments, oldest first. */
export const issueCommentPageSchema = z.object({
  comments: z.array(issueCommentSchema),
  /** What to ask for the comments before these, when there are some. */
  olderComments: z.string().nullable(),
})

export const issueEventSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "closed",
    "reopened",
    "stateChanged",
    "labeled",
    "unlabeled",
    "assigned",
    "unassigned",
    "renamed",
    "referenced",
    "note",
  ]),
  person: issuePersonSchema.nullable(),
  at: z.coerce.date(),
  /** The label, person, state or title it's about. */
  detail: z.string().nullable(),
  url: z.string().nullable(),
})

export const issueDetailSchema = issueSummarySchema.extend({
  /** Markdown, or Jira's JSON document. */
  body: z.string(),
  format: z.enum(["markdown", "adf"]),
  ...issueCommentPageSchema.shape,
  reactions: z.array(issueReactionSchema),
  events: z.array(issueEventSchema),
  linkedPullRequests: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      state: pullRequestStateSchema.nullable().catch(null),
    })
  ),
  /** Every state it can be moved to, and the one it's in. */
  states: z.array(issueStateSchema),
  permissions: z.object({
    edit: z.boolean(),
    state: z.boolean(),
    comment: z.boolean(),
    labels: z.boolean(),
    assignees: z.boolean(),
    react: z.boolean(),
  }),
  hasOneAssignee: z.boolean(),
  hasPriority: z.boolean(),
  /** Which parts of its schedule rcode can set. */
  schedule: z.object({
    start: z.boolean(),
    due: z.boolean(),
    estimate: z.boolean(),
  }),
  startAt: z.string().nullable(),
  estimateMinutes: z.number().nullable(),
  /** Whether what rcode comments stays inside the team. */
  commentsInternally: z.boolean(),
  /** Which files can go with a comment, for this account. */
  attaches: attachesSchema.default("nothing"),
})

export const issueChoicesSchema = z.object({
  people: z.array(issuePersonSchema),
  labels: z.array(issueLabelSchema),
})

export const issuePlacesSchema = z.array(
  z.object({ id: z.string(), name: z.string() })
)

/** A text a place offers to start an issue from, as its tracker keeps it. */
export const issueTemplateSourceSchema = z.object({
  id: z.string(),
  name: z.string(),
  about: z.string(),
  title: z.string(),
  body: z.string(),
  /** A form is GitHub's YAML. */
  format: z.enum(["markdown", "form"]),
  labels: z.array(z.string()),
  /** Where to use it, when only its tracker can show it. */
  url: z.string().nullable(),
})

export type TrackerId = z.infer<typeof trackerSchema>
export type IssueAccount = z.infer<typeof issueAccountSchema>
export type IssuePerson = z.infer<typeof issuePersonSchema>
export type IssueLabel = z.infer<typeof issueLabelSchema>
export type IssueState = z.infer<typeof issueStateSchema>
export type IssueSummary = z.infer<typeof issueSummarySchema>
export type IssueInbox = z.infer<typeof issueInboxSchema>
export type IssueComment = z.infer<typeof issueCommentSchema>
export type IssueCommentPage = z.infer<typeof issueCommentPageSchema>
export type IssueReaction = z.infer<typeof issueReactionSchema>
export type ReactionEmoji = z.infer<typeof reactionEmojiSchema>
export type IssueTemplateSource = z.infer<typeof issueTemplateSourceSchema>
/** A template whose text is Markdown. */
export type IssueTemplate = Omit<IssueTemplateSource, "format">
export type IssueEvent = z.infer<typeof issueEventSchema>
export type IssueDetail = z.infer<typeof issueDetailSchema>
export type IssueChoices = z.infer<typeof issueChoicesSchema>
export type IssuePlace = z.infer<typeof issuePlacesSchema>[number]

/** A day, both ways the trackers take it. */
export type IssueDay = {
  /** `2026-05-04`. */
  on: string
  /** When it is here, in milliseconds. */
  at: number
}

/** A reaction to add or take back, on a comment or the issue itself. */
export type ReactionChange = {
  emoji: ReactionEmoji
  comment: string | null
  add: boolean
}

/** A change to an issue, as `issue_edit` takes it. */
export type IssueChange =
  | { kind: "title"; title: string }
  | { kind: "body"; body: string; expected: string }
  | { kind: "state"; name: string }
  | { kind: "label"; id: string; add: boolean }
  | { kind: "assignee"; id: string; add: boolean }
  | { kind: "comment"; body: string }
  | { kind: "priority"; level: number | null }
  | {
      kind: "schedule"
      start: IssueDay | null
      due: IssueDay | null
      estimateMinutes: number | null
    }
  | ({ kind: "reaction" } & ReactionChange)

/** An issue to create. */
export type NewIssue = {
  /** An `IssuePlace`'s id. */
  place: string
  title: string
  body: string
  priority: number | null
  start: IssueDay | null
  due: IssueDay | null
  estimateMinutes: number | null
  /** The `IssueTemplate` it started from, and the labels that one gives. */
  template?: string
  labels?: string[]
}

/** What connects a tracker without a CLI. */
/** A key that was typed, or where 1Password keeps it. */
export type TrackerForm = ({ token: string } | { reference: VaultRef }) & {
  site?: string
  email?: string
}
