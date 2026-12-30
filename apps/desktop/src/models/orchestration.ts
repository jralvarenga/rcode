import { z } from "zod"

import { agentIdSchema } from "@/models/agents/connection"
import type { AgentId, ChatModel } from "@/models/chat"

/** How a chat came to be, when an agent handed it a task (FR-OR-6). */
export type Delegation = {
  /** The chat whose agent asked for it, and the reply that did. */
  parentId: string
  turnId?: string
  /** The agent it was handed to, to show it before the chat is opened. */
  agent: AgentId
  startedAt: number
  /** Whether the agent that asked still has to be told how it ended. */
  isPending: boolean
  /** Whether the agent that asked, or the person, called it off. */
  isCanceled?: boolean
  canceledAt?: number
  /** Named by the agent, so asking twice doesn't start it twice. */
  requestId?: string
}

export const delegationSchema = z.object({
  parentId: z.string(),
  turnId: z.string().optional(),
  agent: agentIdSchema,
  startedAt: z.number(),
  isPending: z.boolean(),
  isCanceled: z.boolean().optional(),
  canceledAt: z.number().optional(),
  requestId: z.string().optional(),
}) satisfies z.ZodType<Delegation>

/**
 * How a task stands. `waiting` needs an answer from the person, and the last
 * four are over.
 */
export type TaskStatus =
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "interrupted"
  | "cancelled"

/** Who sent a message, when the person didn't write it. */
export type Sender = {
  /** `outside` is an agent outside rcode, over MCP (FR-OR-9). */
  kind: "chat" | "schedule" | "workflow" | "outside"
  /**
   * The chat whose agent sent it, the scheduled task, the workflow's run, or
   * the outside app's sign-in.
   */
  id: string
  title: string
  /** Set when that chat is on another computer. */
  computerName?: string
  /** The key an outside app started a chat with, so a retry starts none. */
  requestId?: string
}

export const senderSchema = z.object({
  kind: z.enum(["chat", "schedule", "workflow", "outside"]),
  id: z.string(),
  title: z.string(),
  computerName: z.string().optional(),
  requestId: z.string().optional(),
}) satisfies z.ZodType<Sender>

export const MIN_INTERVAL_SECONDS = 60

/** When a scheduled task runs. Times are this computer's. */
export const scheduleSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("interval"),
    everySeconds: z
      .number()
      .int()
      .min(MIN_INTERVAL_SECONDS)
      .max(366 * 24 * 3600)
      .describe("Seconds between runs, 60 at least."),
  }),
  z.object({
    type: z.literal("daily"),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, on a 24-hour clock")
      .describe("Local time of day as HH:MM, on a 24-hour clock."),
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .max(7)
      .optional()
      .describe("Days it runs on, 0 for Sunday. Every day when left out."),
  }),
  z.object({
    type: z.literal("once"),
    at: z.iso
      .datetime({ offset: true, error: "Use an ISO time with its offset" })
      .describe("ISO time with its offset, such as 2026-05-01T09:00:00-06:00."),
  }),
])

export type Schedule = z.infer<typeof scheduleSchema>

/** A message rcode sends on its own, once or again and again (FR-OR-7). */
export type ScheduledTask = {
  id: string
  title: string
  prompt: string
  schedule: Schedule
  /** The chat it goes on in. Without one, each run starts a new chat. */
  chatId?: string
  /** Where new chats work: a project's folder, and in a worktree or not. */
  folder?: string
  inWorktree: boolean
  model: ChatModel
  effort?: string
  access: "ask" | "edits" | "full"
  isEnabled: boolean
  createdAt: number
  /** Missing while it's paused, or when it has run for the last time. */
  nextRunAt?: number
  lastRunAt?: number
  /** The chat of the last run. */
  lastChatId?: string
  /** Why the last run didn't start. */
  lastError?: string
}
