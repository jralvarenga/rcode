import type {
  AgentPermission,
  AgentQuestion,
  AgentTool,
  FileDiff,
  PlanStep,
} from "@/models/agents/session"
import type { ContextUsage } from "@/models/agents/usage"

export type AgentId = "claude" | "openai" | "grok" | "gemini" | "antigravity"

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

export type ChatAttachment = {
  id: string
  file: File
  kind: "image" | "text" | "pdf" | "file"
  url?: string
}

/** How much an agent may do without asking (FR-AG-4). */
export type Access = "ask" | "edits" | "full"

/** A message as it was sent, with everything needed to send it again. */
export type Prompt = {
  id: string
  text: string
  attachments: ChatAttachment[]
  model: ChatModel
  effort: string | undefined
  access: Access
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
export type PlanPart = Timed & { type: "plan"; steps: PlanStep[] }
export type NoticePart = Timed & { type: "notice"; text: string }
export type ReplyPart =
  TextPart | ThinkingPart | ToolPart | PlanPart | NoticePart

export type TurnStatus = "running" | "completed" | "interrupted" | "failed"

/** One message and everything the agent did to answer it. */
export type ChatTurn = Timed & {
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

export type Chat = {
  id: string
  title: string
  updatedAt: Date
  /** What its agent is doing, when it's doing something. */
  activity?: "running" | "waiting"
}

export type Conversation = Chat & {
  /** Where the agent works. Missing for a chat without a project. */
  folder: string | undefined
  turns: ChatTurn[]
  /** Follow-ups written while the agent works, in order. */
  queue: Prompt[]
  requests: ChatRequest[]
  context?: ContextUsage
}
