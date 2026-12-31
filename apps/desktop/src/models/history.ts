import { z } from "zod"

import {
  diffSchema,
  permissionSchema,
  planStepSchema,
  questionSchema,
  toolSchema,
} from "@/models/agents/session"
import { changeRecordSchema } from "@/models/change-record"
import type {
  AgentThread,
  BranchOrigin,
  ChatAttachment,
  ChatModel,
  ChatRequest,
  ChatTurn,
  Comparison,
  Draft,
  ImportOrigin,
  Mention,
  NewWorktree,
  ProjectMove,
  Prompt,
  PullRequestLink,
  ReachedLimit,
  ReplyPart,
  SideOrigin,
  Workspace,
} from "@/models/chat"
import {
  askedFromSchema,
  awayTaskSchema,
  computerRefSchema,
  movedFromSchema,
  movedToSchema,
  projectPlaceSchema,
} from "@/models/computer"
import { lineCommentSchema } from "@/models/line-comment"
import {
  type ScheduledTask,
  scheduleSchema,
  senderSchema,
} from "@/models/orchestration"
import { secretRequestSchema } from "@/models/secret"
import { watchOriginSchema, watchSchema } from "@/models/watch"

/** What the desktop side returns. The `data` in it is JSON of its own. */
export const historySchema = z.object({
  chats: z.array(
    z.object({
      id: z.string(),
      folder: z.string().nullable(),
      title: z.string(),
      updatedAt: z.number(),
      isPinned: z.boolean(),
      archivedAt: z.number().nullable(),
      status: z
        .enum(["running", "completed", "interrupted", "failed"])
        .nullable()
        .catch(null),
      isUnread: z.boolean(),
      branch: z.string().nullable(),
      /** JSON of its links, since only the window reads them. */
      pullRequests: z.string().nullable(),
      /** JSON of its issues' links, for the same reason. */
      issues: z.string().nullable().catch(null),
      isWatching: z.boolean().catch(false),
      worktree: z.string().nullable().catch(null),
      settledAt: z.number().nullable().catch(null),
      unsettledAt: z.number().nullable().catch(null),
      askedAt: z.number().nullable().catch(null),
      /** JSON of who started it, since only the window reads it. */
      delegation: z.string().nullable().catch(null),
      /** JSON of the plan limit that stopped it, for the same reason. */
      limit: z.string().nullable().catch(null),
      snoozedUntil: z.number().nullable().catch(null),
      /** JSON of the chat it's a side chat of. */
      sideOf: z.string().nullable().catch(null),
      /** The sidebar group it's in. */
      groupId: z.string().nullable().catch(null),
    })
  ),
  projects: z.array(z.object({ id: z.string(), data: z.string() })),
  drafts: z.array(z.object({ chatId: z.string(), data: z.string() })),
  groups: z.array(z.object({ id: z.string(), data: z.string() })).catch([]),
})

export const savedChatSchema = historySchema.shape.chats.element
  .extend({ data: z.string(), turns: z.array(z.string()) })
  .nullable()

// What isn't in the schemas below is lost with a restart, so anything new in a
// chat goes here too.

const agentSchema = z.enum([
  "claude",
  "openai",
  "grok",
  "opencode",
  "copilot",
  "pi",
  "kiro",
  "fx",
  "muse",
  "gemini",
  "antigravity",
])

export const accessSchema = z.enum(["ask", "edits", "full"])

export const chatModelSchema = z.object({
  id: z.string(),
  agent: agentSchema,
  cliId: z.string(),
  name: z.string(),
  note: z.string().nullable(),
  isDefault: z.boolean(),
  efforts: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        modelId: z.string().nullable(),
      })
    )
    .readonly(),
  defaultEffort: z.string().nullable(),
}) satisfies z.ZodType<ChatModel>

export const windowCaptureSourceSchema = z.object({
  app: z.string(),
  title: z.string(),
  text: z.string().nullish(),
})

export const attachmentSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  name: z.string(),
  size: z.number(),
  type: z.string(),
  kind: z.enum(["image", "text", "pdf", "file"]),
  saved: z.string().optional(),
  capture: windowCaptureSourceSchema.optional(),
}) satisfies z.ZodType<ChatAttachment>

export const mentionsSchema = z
  .array(
    z.object({
      kind: z.enum([
        "mode",
        "skill",
        "plugin",
        "server",
        "chat",
        "file",
        "command",
      ]),
      id: z.string(),
      name: z.string(),
      agent: agentSchema.optional(),
      path: z.string().optional(),
      icon: z.string().optional(),
      iconDark: z.string().optional(),
    }) satisfies z.ZodType<Mention>
  )
  .optional()
  .catch(undefined)

export const lineCommentsSchema = z
  .array(lineCommentSchema)
  .optional()
  .catch(undefined)

export const promptSchema = z.object({
  id: z.string(),
  text: z.string(),
  attachments: z.array(attachmentSchema),
  model: chatModelSchema,
  effort: z.string().optional(),
  access: accessSchema,
  mode: z.enum(["plan", "ask", "goal"]).optional().catch(undefined),
  mentions: mentionsSchema,
  lineComments: lineCommentsSchema,
  watch: watchOriginSchema.optional(),
  sentBy: senderSchema.optional(),
  guest: z
    .object({ name: z.string(), shareId: z.string() })
    .optional()
    .catch(undefined),
}) satisfies z.ZodType<Prompt>

const timed = {
  id: z.string(),
  startedAt: z.number(),
  endedAt: z.number().optional(),
}

const partSchema = z.discriminatedUnion("type", [
  z.object({ ...timed, type: z.literal("text"), text: z.string() }),
  z.object({ ...timed, type: z.literal("thinking"), text: z.string() }),
  z.object({ ...timed, type: z.literal("tool"), tool: toolSchema }),
  z.object({
    ...timed,
    type: z.literal("subagentText"),
    parentId: z.string(),
    text: z.string(),
  }),
  z.object({
    ...timed,
    type: z.literal("plan"),
    steps: z.array(planStepSchema),
    explanation: z.string().optional(),
  }),
  z.object({ ...timed, type: z.literal("planDocument"), text: z.string() }),
  z.object({
    ...timed,
    type: z.literal("html"),
    title: z.string(),
    html: z.string(),
    height: z.number().positive(),
    text: z.string(),
  }),
  z.object({ ...timed, type: z.literal("notice"), text: z.string() }),
]) satisfies z.ZodType<ReplyPart>

export const turnSchema = z.object({
  ...timed,
  prompt: promptSchema.optional(),
  model: chatModelSchema,
  parts: z.array(partSchema),
  status: z.enum(["running", "completed", "interrupted", "failed"]),
  error: z.string().optional(),
  changes: z.array(diffSchema).optional(),
  isUndone: z.boolean().optional(),
  record: changeRecordSchema.optional().catch(undefined),
}) satisfies z.ZodType<ChatTurn>

const newWorktree = {
  base: z.string().optional(),
  branch: z.string().optional(),
  isLocal: z.boolean().optional(),
}

const workspaceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("checkout") }),
  z.object({
    kind: z.literal("worktree"),
    path: z.string(),
    branch: z.string().optional(),
  }),
  z.object({ kind: z.literal("new"), ...newWorktree }),
]) satisfies z.ZodType<Workspace>

export const requestsSchema = z.array(
  z.discriminatedUnion("type", [
    permissionSchema.extend({ type: z.literal("permission") }),
    z.object({
      type: z.literal("question"),
      id: z.string(),
      questions: z.array(questionSchema),
    }),
    secretRequestSchema,
  ])
) satisfies z.ZodType<ChatRequest[]>

/**
 * What the page that has a chat knows about its agent, for the page that goes
 * on with it (FR-RM-2). It means nothing once `run` is over.
 */
export const liveSchema = z.object({
  run: z.string(),
  /** The message that hasn't reached its agent. */
  undelivered: z.string().optional(),
  /** The message its agent hasn't started on. */
  unread: z.string().optional(),
  steering: z.array(z.string()),
  steered: z.string().optional(),
  setupNote: z.string().optional(),
  requests: requestsSchema,
  /** Missing while it has no agent yet. */
  session: z
    .object({
      id: z.string(),
      /** The last batch of events that is in the chat. */
      seq: z.number(),
      agent: agentSchema,
      folder: z.string().optional(),
      worktree: z.string().optional(),
      otherFolders: z.array(z.string()),
      knowsProject: z.boolean().optional(),
      contextMap: z.string().optional(),
      suggests: z.boolean(),
      mcpRevision: z.number().catch(0),
      keyRevision: z.number().catch(0),
      nativeId: z.string().optional(),
      informed: z.boolean(),
      watchInstructions: z.boolean().optional(),
      hasUndone: z.boolean().optional(),
      branch: z.string().optional(),
    })
    .optional(),
})

export type LiveChat = z.infer<typeof liveSchema>

const projectMoveSchema = z.object({
  at: z.number(),
  from: z.string().optional(),
  fromWorktree: z.string().optional(),
  to: z.string().optional(),
}) satisfies z.ZodType<ProjectMove>

/** Everything about a chat besides its messages and what the list shows. */
export const chatDataSchema = z.object({
  queue: z.array(promptSchema),
  newWorktree: z.object(newWorktree).optional() satisfies z.ZodType<
    NewWorktree | undefined
  >,
  branchedFrom: z
    .object({ chatId: z.string(), title: z.string(), turnId: z.string() })
    .optional()
    .catch(undefined) satisfies z.ZodType<BranchOrigin | undefined>,
  importedFrom: z
    .object({ agent: agentSchema, id: z.string(), turnId: z.string() })
    .optional()
    .catch(undefined) satisfies z.ZodType<ImportOrigin | undefined>,
  comparison: z
    .object({
      id: z.string(),
      chats: z.array(
        z.object({ chatId: z.string(), agent: agentSchema, model: z.string() })
      ),
    })
    .optional()
    .catch(undefined) satisfies z.ZodType<Comparison | undefined>,
  context: z
    .object({
      usedTokens: z.number(),
      maxTokens: z.number(),
      segments: z.array(z.object({ label: z.string(), tokens: z.number() })),
    })
    .optional(),
  thread: z
    .object({
      agent: agentSchema,
      id: z.string(),
      hasUndone: z.boolean().optional(),
      watchInstructions: z.boolean().optional(),
    })
    .optional() satisfies z.ZodType<AgentThread | undefined>,
  live: liveSchema.optional().catch(undefined),
  /** The cards that wait for a secret, which outlast the agent's session. */
  secrets: z.array(secretRequestSchema).optional().catch(undefined),
  // Without it, the chat would look like one whose agent was cut off.
  away: awayTaskSchema.optional(),
  askedFrom: askedFromSchema.optional().catch(undefined),
  movedTo: movedToSchema.optional().catch(undefined),
  movedFrom: movedFromSchema.optional().catch(undefined),
  projectMoves: z
    .array(projectMoveSchema)
    .optional()
    .catch(undefined) satisfies z.ZodType<ProjectMove[] | undefined>,
  taskDeletedAt: z.number().optional().catch(undefined),
  // One that can't be read is dropped, not the whole chat.
  watches: z
    .array(z.unknown())
    .optional()
    .transform((items) =>
      items?.flatMap((item) => {
        const watch = watchSchema.safeParse(item)
        return watch.success ? [watch.data] : []
      })
    ),
})

export const pullRequestLinksSchema = z.array(
  z.object({ url: z.string(), isHidden: z.boolean().optional() })
) satisfies z.ZodType<PullRequestLink[]>

export const issueLinksSchema = z.array(z.string())

export const sideOriginSchema = z.object({
  chatId: z.string(),
  turnId: z.string().optional(),
}) satisfies z.ZodType<SideOrigin>

export const reachedLimitSchema = z.object({
  resetsAt: z.number().optional(),
  windowMinutes: z.number().optional(),
  resumes: z.boolean().optional(),
  isSnoozed: z.boolean().optional(),
  isOver: z.boolean().optional(),
}) satisfies z.ZodType<ReachedLimit>

export const scheduledTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  schedule: scheduleSchema,
  chatId: z.string().optional(),
  folder: z.string().optional(),
  inWorktree: z.boolean(),
  model: chatModelSchema,
  effort: z.string().optional(),
  access: accessSchema,
  isEnabled: z.boolean(),
  createdAt: z.number(),
  nextRunAt: z.number().optional(),
  lastRunAt: z.number().optional(),
  lastChatId: z.string().optional(),
  lastError: z.string().optional(),
}) satisfies z.ZodType<ScheduledTask>

export const draftSchema = z.object({
  text: z.string(),
  mentions: mentionsSchema,
  lineComments: lineCommentsSchema,
  attachments: z.array(attachmentSchema),
  folder: z.string().optional(),
  workspace: workspaceSchema.optional().catch(undefined),
  computerId: z.string().optional(),
  remoteStart: z
    .object({
      computer: computerRefSchema,
      place: projectPlaceSchema,
      prompt: promptSchema,
      pullRequest: z.string().optional(),
      issue: z.string().optional(),
      isAutomatic: z.boolean().optional(),
    })
    .optional(),
  model: chatModelSchema.optional(),
  effort: z.string().optional(),
  pullRequest: z.string().optional(),
  issue: z.string().optional(),
  models: z
    .array(z.object({ model: chatModelSchema, effort: z.string().optional() }))
    .optional()
    .catch(undefined),
  updatedAt: z.number(),
}) satisfies z.ZodType<Draft>
