import type {
  AgentPermission,
  AgentQuestion,
  AgentTool,
  FileDiff,
  PlanStep,
} from "@/models/agents/session"
import type { ContextUsage } from "@/models/agents/usage"
import type { ChangeRecord } from "@/models/change-record"
import type {
  AskedFrom,
  AwayTask,
  ComputerRef,
  MovedFrom,
  MovedTo,
  ProjectPlace,
} from "@/models/computer"
import type { LineComment } from "@/models/line-comment"
import type { Delegation, Sender } from "@/models/orchestration"
import type { SecretRequest } from "@/models/secret"
import type { Watch, WatchOrigin } from "@/models/watch"

export type AgentId =
  | "claude"
  | "openai"
  | "grok"
  | "opencode"
  | "copilot"
  | "pi"
  | "kiro"
  | "fx"
  | "muse"
  | "gemini"
  | "antigravity"

export type Effort = {
  id: string
  label: string
  /** The model id to pass for this effort, when the CLI has one per effort. */
  modelId: string | null
}

export type ChatModel = {
  /** Unique across providers, which can offer the same model. */
  id: string
  agent: AgentId
  /** The id the provider's CLI knows it by. */
  cliId: string
  name: string
  note: string | null
  isDefault: boolean
  efforts: readonly Effort[]
  defaultEffort: string | null
}

export type WindowCaptureSource = {
  app: string
  title: string
  text?: string | null
}

export type ChatAttachment = {
  id: string
  /** The chat it was added to, which keeps a copy of it. */
  chatId: string
  name: string
  size: number
  /** Its media type, or empty when it isn't known. */
  type: string
  kind: "image" | "text" | "pdf" | "file"
  capture?: WindowCaptureSource
  /** The name of the chat's copy, once it was made. */
  saved?: string
  /** Its content. Missing after a restart, when only the copy is left. */
  file?: File
  url?: string
}

/** How much an agent may do without asking (FR-AG-4). */
export type Access = "ask" | "edits" | "full"

/** What a message is for, when it isn't plain work. */
export type PromptMode = "plan" | "ask" | "goal"

/** Something picked in the composer's menu and named in the text. */
export type Mention = {
  kind: "mode" | "skill" | "plugin" | "server" | "chat" | "file" | "command"
  /** A mode, a plugin's id, a chat's id, or the name its CLI knows it by. */
  id: string
  /** What the text shows. */
  name: string
  /** Whose skill, plugin or server it is. Others don't have it. */
  agent?: AgentId
  /** The skill's file, for the CLIs that ask for it. */
  path?: string
  icon?: string
  iconDark?: string
}

/** A message as it was sent, with everything needed to send it again. */
export type Prompt = {
  id: string
  text: string
  attachments: ChatAttachment[]
  model: ChatModel
  effort?: string
  access: Access
  mode?: PromptMode
  /** What was picked, written in the text as `@name` or `/skill`. */
  mentions?: Mention[]
  /** Lines of diffs and files it's about. */
  lineComments?: LineComment[]
  /** The watch that sent it, when the person didn't. */
  watch?: WatchOrigin
  /** The agent or scheduled task that sent it, when the person didn't. */
  sentBy?: Sender
  /** The guest who wrote it, when the person sent a guest's message. */
  guest?: GuestAuthor
}

/** A guest the chat was shared with (FR-RM-5), whose message the person sent. */
export type GuestAuthor = {
  /** What they called themselves. Untrusted, like their text. */
  name: string
  shareId: string
}

type Timed = {
  id: string
  startedAt: number
  /** Missing while it goes on. */
  endedAt?: number
}

export type TextPart = Timed & { type: "text"; text: string }
export type ThinkingPart = Timed & { type: "thinking"; text: string }
export type ToolPart = Timed & { type: "tool"; tool: AgentTool }
/** A message a subagent wrote, inside the `agent` tool call `parentId`. */
export type SubagentTextPart = Timed & {
  type: "subagentText"
  parentId: string
  text: string
}
export type PlanPart = Timed & {
  type: "plan"
  steps: PlanStep[]
  /** Why the agent made the plan, when it says. */
  explanation?: string
}
/** A plan the agent wrote for the person to read before any work starts. */
export type PlanDocumentPart = Timed & { type: "planDocument"; text: string }
export type NoticePart = Timed & { type: "notice"; text: string }
export type HtmlPart = Timed & {
  type: "html"
  title: string
  html: string
  height: number
  text: string
}

export type ReplyPart =
  | HtmlPart
  | TextPart
  | ThinkingPart
  | ToolPart
  | SubagentTextPart
  | PlanPart
  | PlanDocumentPart
  | NoticePart

export type TurnStatus = "running" | "completed" | "interrupted" | "failed"

/** One message and everything the agent did to answer it. */
export type ChatTurn = Timed & {
  record?: ChangeRecord
  /** Missing when the agent went on by itself, after a background task. */
  prompt?: Prompt
  model: ChatModel
  parts: ReplyPart[]
  status: TurnStatus
  error?: string
  /** Every file it changed, when its tools don't tell. */
  changes?: FileDiff[]
  /** Whether its file changes were taken back. */
  isUndone?: boolean
}

/** Something the agent waits for. */
export type ChatRequest =
  | ({ type: "permission" } & AgentPermission)
  | { type: "question"; id: string; questions: AgentQuestion[] }
  | SecretRequest

/** A worktree still to be made, with what was chosen for it. */
export type NewWorktree = {
  /** The branch it starts from. Without one, the repository's main branch. */
  base?: string
  /** Its own branch. Without one, it's named after the chat. */
  branch?: string
  /**
   * Starts from the branch as it is here, or from the remote's latest commit
   * when false. Without one, Settings decide.
   */
  isLocal?: boolean
}

/** Which checkout of a folder's repository a new chat works in. */
export type Workspace =
  | { kind: "checkout" }
  | { kind: "worktree"; path: string; branch?: string }
  | ({ kind: "new" } & NewWorktree)

/** What was written but not sent, with the choices made for it. */
export type Draft = {
  text: string
  /** What was picked for it. The ones not in the text anymore don't count. */
  mentions?: Mention[]
  attachments: ChatAttachment[]
  lineComments?: LineComment[]
  /** Where a new chat will work. A chat that exists keeps its own. */
  folder?: string
  /** Which checkout of the folder. Missing until one is chosen. */
  workspace?: Workspace
  /** A computer chosen explicitly for this draft. */
  computerId?: string
  /** Kept before sending, so retries can only send the same prompt there. */
  remoteStart?: {
    computer: ComputerRef
    place: ProjectPlace
    prompt: Prompt
    pullRequest?: string
    issue?: string
    /** Whether load balancing chose the computer, not the person. */
    isAutomatic?: boolean
  }
  /** Missing until one is chosen. */
  model?: ChatModel
  effort?: string
  /** The pull request it was started about, linked once it's sent. */
  pullRequest?: string
  /** The issue it was started about, for the same reason. */
  issue?: string
  /** Set while it goes to several models at once, each in a chat of its own. */
  models?: ModelChoice[]
  updatedAt: number
}

/** A model with the reasoning effort chosen for it. */
export type ModelChoice = {
  model: ChatModel
  effort?: string
}

/** One of the chats that were sent the same prompt. */
export type ComparedChat = {
  chatId: string
  agent: AgentId
  /** The model's name when it was sent. */
  model: string
}

/** The chats one prompt went to, one per model, the same in each of them. */
export type Comparison = {
  id: string
  chats: ComparedChat[]
}

/** The plan limit that stopped a chat's agent, until it goes on. */
export type ReachedLimit = {
  /** When there is use again. Missing while nothing says. */
  resetsAt?: number
  /** How long its window is, such as five hours. */
  windowMinutes?: number
  /** Whether the agent goes on by itself then. */
  resumes?: boolean
  /** Whether the chat was put away until then. */
  isSnoozed?: boolean
  /** Whether it reset and the agent hasn't gone on. */
  isOver?: boolean
}

/** A pull request linked to a chat, by its agent or by the person. */
export type PullRequestLink = {
  url: string
  /** Taken off by the person, so nothing links it again on its own. */
  isHidden?: boolean
}

export type Chat = {
  id: string
  title: string
  updatedAt: Date
  isPinned?: boolean
  /** Whether something written in it wasn't sent. */
  hasDraft?: boolean
  /** Whether it was never sent, so its draft is all there is. */
  isUnsent?: boolean
  /** How its last reply ended. */
  status?: Exclude<TurnStatus, "running">
  /** Whether it has a reply nobody has seen. */
  isUnread?: boolean
  /** Who answered last, once its messages were read. */
  agent?: AgentId
  /** The git branch its agent was last on. */
  branch?: string
  /** The pull requests it's about, the latest linked first. */
  pullRequests?: PullRequestLink[]
  /** The links of the issues it's about, the latest linked first. */
  issues?: string[]
  /** What its agent is doing, when it's doing something. */
  activity?: "running" | "waiting" | "watching"
  /** Whether a watch will wake its agent. */
  isWatching?: boolean
  /** The plan limit that stopped its agent. */
  limit?: ReachedLimit
}

/** What the list needs to know about a chat. */
export type ChatSummary = Pick<
  Chat,
  | "id"
  | "title"
  | "updatedAt"
  | "isPinned"
  | "status"
  | "isUnread"
  | "branch"
  | "pullRequests"
  | "issues"
  | "isWatching"
  | "limit"
> & {
  /** Its place in a project. Missing for a chat without one. */
  folder: string | undefined
  /** Where the agent works, when that is a git worktree of the folder. */
  worktree?: string
  /** Missing while it's listed. */
  archivedAt?: Date
  /** When it was put away as done. Writing in it brings it back. */
  settledAt?: Date
  /** When it was brought back by hand, so it doesn't settle on its own. */
  unsettledAt?: Date
  /** When the person last wrote in it. */
  askedAt?: Date
  /** When it comes back from being snoozed, while it is. */
  snoozedUntil?: Date
  /** The task it works on, when another chat's agent started it. */
  delegation?: Delegation
  /** The chat it's a side chat of (`/btw`). Lists leave it to that chat. */
  sideOf?: SideOrigin
  /** The sidebar group it's in, while it's in one. */
  groupId?: string
}

/** The chat a side chat is about, which it knows up to `turnId`. */
export type SideOrigin = { chatId: string; turnId?: string }

/** A chat as the sidebar lists it, with what decides where. */
export type ListedChat = Chat &
  Pick<
    ChatSummary,
    | "folder"
    | "worktree"
    | "archivedAt"
    | "settledAt"
    | "unsettledAt"
    | "askedAt"
    | "snoozedUntil"
    | "delegation"
    | "sideOf"
    | "groupId"
  >

/** Which chats a list shows. */
export type ChatView = "active" | "archived"

/** The conversation an agent has about a chat, to go on after a restart. */
export type AgentThread = {
  agent: AgentId
  /** The id its CLI knows it by. */
  id: string
  /** Whether its edits were taken back, which it hasn't been told. */
  hasUndone?: boolean
  watchInstructions?: boolean
}

/**
 * A move of a chat to another project, or to none. Its messages from before
 * `at` worked in `from`, whose files stayed there.
 */
export type ProjectMove = {
  at: number
  /** The project folder it left. Missing for a chat that had none. */
  from?: string
  /** The worktree of that folder it worked in, if any. */
  fromWorktree?: string
  /** Missing for a move to no project. */
  to?: string
}

/** The chat another one was branched off from. */
export type BranchOrigin = {
  chatId: string
  /** What it was called then. */
  title: string
  /** The last turn that was copied. What follows is the new chat's own. */
  turnId: string
}

/** The conversation of a CLI it was imported from. */
export type ImportOrigin = {
  agent: AgentId
  id: string
  /** The last turn that was imported. What follows was asked in rcode. */
  turnId: string
}

export type Conversation = ChatSummary & {
  importedFrom?: ImportOrigin
  branchedFrom?: BranchOrigin
  /** Set when its first prompt went to other models too. */
  comparison?: Comparison
  /** Set when its agent works on another computer, and this only follows it. */
  away?: AwayTask
  /** Set on the computer that does the work of such a task. */
  askedFrom?: AskedFrom
  /** The computer it goes on on. Writing in it here goes on here. */
  movedTo?: MovedTo
  movedFrom?: MovedFrom
  /** Its moves to other projects, the first first. */
  projectMoves?: ProjectMove[]
  turns: ChatTurn[]
  /** Follow-ups written while the agent works, in order. */
  queue: Prompt[]
  requests: ChatRequest[]
  /** The worktree its agent waits for, until it's made. */
  newWorktree?: NewWorktree
  /** What is being done before its agent can start. It isn't saved. */
  preparing?: string
  context?: ContextUsage
  /** Missing until its agent has read what was said. */
  thread?: AgentThread
  /** What its agent asked rcode to wait for, over or not. */
  watches?: Watch[]
  /** When a task it waited for was deleted, which its agent isn’t told. */
  taskDeletedAt?: number
}
