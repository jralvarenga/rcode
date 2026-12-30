import { z } from "zod"
import { agentCommandSchema } from "@/models/agents/extras"

import type { Access } from "@/models/chat"

export const diffSchema = z.object({
  path: z.string(),
  /** What happened to the file as a whole. */
  change: z.enum(["created", "edited", "deleted"]),
  /** Lines prefixed with `+`, `-` or a space. `@@` separates distant parts. */
  lines: z.array(z.string()),
  /**
   * The line of the new file each part starts at, or of the old one when it was
   * deleted. Empty when it isn't known.
   */
  starts: z.array(z.number()),
  added: z.number(),
  removed: z.number(),
  /** Whether it isn't text, so it has no lines. */
  isBinary: z.boolean(),
})

const toolKindSchema = z.enum([
  "command",
  "edit",
  "read",
  "search",
  "web",
  "agent",
  "other",
])

export const toolSchema = z.object({
  id: z.string(),
  kind: toolKindSchema,
  subject: z.string(),
  status: z.enum(["running", "done", "failed", "declined"]),
  output: z.string().nullable(),
  diffs: z.array(diffSchema),
  parentId: z.string().nullable(),
  /** What a subagent was asked to do. Saved chats from before have none. */
  prompt: z.string().nullish(),
  /** The kind of subagent, when the agent picked one. */
  agent: z.string().nullish(),
  /** How the CLI presents the MCP server and tool of a call, when it does. */
  integration: z
    .object({
      name: z.string().nullable(),
      action: z.string().nullable(),
      /** The site its icon is from. */
      site: z.string().nullable(),
    })
    .nullish(),
})

export const planStepSchema = z.object({
  text: z.string(),
  status: z.enum(["pending", "running", "done"]),
})

export const permissionSchema = z.object({
  id: z.string(),
  toolId: z.string().nullable(),
  kind: toolKindSchema,
  subject: z.string(),
  reason: z.string().nullable(),
  diffs: z.array(diffSchema),
  canAlwaysAllow: z.boolean(),
})

export const questionSchema = z.object({
  id: z.string(),
  header: z.string(),
  text: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string() })),
  multiple: z.boolean(),
})

/** What an agent session reports, the same for every provider (FR-AG-2). */
export const sessionEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), nativeId: z.string() }),
  z.object({ type: z.literal("forgotten") }),
  z.object({ type: z.literal("turnStarted") }),
  z.object({
    type: z.literal("commands"),
    commands: z.array(agentCommandSchema),
  }),
  z.object({ type: z.literal("text"), id: z.string(), delta: z.string() }),
  z.object({ type: z.literal("thinking"), id: z.string(), delta: z.string() }),
  z.object({
    type: z.literal("subagentText"),
    id: z.string(),
    parentId: z.string(),
    text: z.string(),
  }),
  z.object({ type: z.literal("tool"), tool: toolSchema }),
  z.object({
    type: z.literal("toolOutput"),
    id: z.string(),
    delta: z.string(),
  }),
  z.object({
    type: z.literal("plan"),
    steps: z.array(planStepSchema),
    explanation: z.string().optional(),
  }),
  /** A plan to read before any work starts, whole or in pieces. */
  z.object({
    type: z.literal("planDocument"),
    id: z.string(),
    delta: z.string(),
  }),
  z.object({ type: z.literal("permission"), request: permissionSchema }),
  z.object({
    type: z.literal("question"),
    id: z.string(),
    questions: z.array(questionSchema),
  }),
  z.object({ type: z.literal("requestClosed"), id: z.string() }),
  z.object({
    type: z.literal("context"),
    usedTokens: z.number(),
    maxTokens: z.number(),
    segments: z.array(z.object({ label: z.string(), tokens: z.number() })),
  }),
  z.object({ type: z.literal("notice"), message: z.string() }),
  z.object({ type: z.literal("changes"), diffs: z.array(diffSchema) }),
  /** The plan has no use left, which is why the turn is about to fail. */
  z.object({
    type: z.literal("limitReached"),
    resetsAt: z.number().nullable(),
    windowMinutes: z.number().nullable(),
  }),
  z.object({
    type: z.literal("turnEnded"),
    outcome: z.enum(["completed", "interrupted", "failed"]),
    message: z.string().nullable(),
  }),
  /** The CLI is gone, with the subagents that went on after its reply. */
  z.object({ type: z.literal("closed") }),
  /** What the person may write next. Empty takes back the one before. */
  z.object({ type: z.literal("suggestion"), text: z.string() }),
])

export type SessionEvent = z.infer<typeof sessionEventSchema>
export type AgentTool = z.infer<typeof toolSchema>
export type ToolKind = AgentTool["kind"]
export type FileDiff = z.infer<typeof diffSchema>
export type PlanStep = z.infer<typeof planStepSchema>
export type AgentPermission = z.infer<typeof permissionSchema>
export type AgentQuestion = z.infer<typeof questionSchema>

export type SessionSettings = {
  model: string
  effort: string | null
  access: Access
  /** Neither one changes files, whatever the access. */
  mode?: "plan" | "ask"
}

/** What goes with a message besides its text. */
export type TurnExtras = {
  /** Skills and plugins for the CLIs that take them apart from the text. */
  mentions?: { kind: "skill" | "plugin"; name: string; path: string }[]
  /** What the agent keeps working toward until it's done. */
  goal?: string
  command?: string
}

export type SessionAnswer =
  | { type: "allow" }
  | { type: "alwaysAllow" }
  | { type: "deny" }
  | { type: "answers"; answers: Record<string, string[]> }

export const sessionAnswerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("allow") }),
  z.object({ type: z.literal("alwaysAllow") }),
  z.object({ type: z.literal("deny") }),
  z.object({
    type: z.literal("answers"),
    answers: z.record(z.string(), z.array(z.string())),
  }),
]) satisfies z.ZodType<SessionAnswer>
