import { z } from "zod"
import { agentIdSchema } from "@/models/agents/connection"
import { sessionAnswerSchema } from "@/models/agents/session"
import {
  askedFromSchema,
  computerCapacitySchema,
  computerDetailsSchema,
  movedFromSchema,
  projectPlaceSchema,
  sentFileSchema,
  workSchema,
} from "@/models/computer"
import {
  chatModelSchema,
  issueLinksSchema,
  promptSchema,
  pullRequestLinksSchema,
  requestsSchema,
  turnSchema,
} from "@/models/history"
import { watchSchema } from "@/models/watch"

export type { ProjectPlace as Place } from "@/models/computer"

const chatId = z.string().min(1).max(100)

const targetSchema = z.object({
  provider: agentIdSchema,
  model: z.string().optional(),
  effort: z.string().optional(),
})

const movedChatSchema = z.object({
  id: chatId,
  title: z.string(),
  isPinned: z.boolean().optional(),
  pullRequests: pullRequestLinksSchema.optional(),
  issues: issueLinksSchema.optional(),
  /** When the person last wrote in it. */
  askedAt: z.number().optional(),
  turns: z.array(turnSchema),
  queue: z.array(promptSchema),
  watches: z.array(watchSchema).optional(),
  movedFrom: movedFromSchema,
})

export type MovedChat = z.infer<typeof movedChatSchema>

/**
 * What rcode asks the rcode of another computer (FR-RM-3), and what comes
 * back. Both ends check it, since they can be of different versions.
 */
export const requests = {
  /** What the computer has, for the agent that picks one. */
  describe: { payload: z.object({}), answer: computerDetailsSchema },
  /** Whether it can take some work, before anything is sent or stopped. */
  prepare: {
    payload: z.object({
      place: projectPlaceSchema.optional(),
      target: targetSchema.optional(),
    }),
    answer: z.object({
      model: chatModelSchema.optional(),
      effort: z.string().optional(),
    }),
  },
  projectCapacity: {
    payload: z.object({ place: projectPlaceSchema, target: targetSchema }),
    answer: computerCapacitySchema,
  },
  startProjectChat: {
    payload: z.object({
      chatId,
      place: projectPlaceSchema,
      prompt: promptSchema,
      files: z.array(sentFileSchema),
      pullRequest: z.string().optional(),
      issue: z.string().optional(),
      /** Sent by load balancing, so it gets a worktree of its own. */
      isAutomatic: z.boolean().optional(),
    }),
    answer: z.object({ chatId }),
  },
  /** Whether a chat sent here started, before its draft goes back. */
  findProjectChat: {
    payload: z.object({ chatId, promptId: z.string() }),
    answer: z.object({ isStarted: z.boolean() }),
  },
  startTask: {
    payload: z.object({
      chatId,
      title: z.string(),
      prompt: promptSchema,
      askedFrom: askedFromSchema,
      place: projectPlaceSchema.optional(),
      work: workSchema.optional(),
    }),
    answer: z.object({}),
  },
  /** Sends a task on with another message. */
  sendTask: {
    payload: z.object({
      chatId,
      prompt: promptSchema,
      files: z.array(sentFileSchema),
    }),
    answer: z.object({}),
  },
  /** Answers when there is something new, or after a while. */
  readTask: {
    payload: z.object({
      chatId,
      /** What the asking computer has already. */
      version: z.string().optional(),
      /** The first turn to send. All of them without it. */
      from: z.string().optional(),
    }),
    answer: z.discriminatedUnion("state", [
      z.object({ state: z.literal("missing") }),
      z.object({ state: z.literal("same") }),
      z.object({
        state: z.literal("new"),
        version: z.string(),
        isOver: z.boolean(),
        /** Whether `turns` start at `from`. */
        isPart: z.boolean(),
        turns: z.array(turnSchema),
        requests: requestsSchema,
      }),
    ]),
  },
  stopTask: { payload: z.object({ chatId }), answer: z.object({}) },
  answerTask: {
    payload: z.object({
      chatId,
      requestId: z.string(),
      reply: sessionAnswerSchema,
    }),
    answer: z.object({}),
  },
  /**
   * Answers a task's secret card from the computer that handed it out. The
   * secret is saved where the task runs, and a 1Password reference is read
   * there only with the account it names, when that one is on there. `null`
   * declines it.
   */
  answerTaskSecret: {
    payload: z.object({
      chatId,
      requestId: z.string(),
      values: z
        .record(
          z.string(),
          z.union([
            z.string().max(65_536),
            z.object({
              reference: z.string().max(1024),
              account: z.string().max(253).optional(),
            }),
          ])
        )
        .nullable(),
    }),
    answer: z.object({}),
  },
  /** Packs what a task did since the commit it started from. */
  collectTask: {
    payload: z.object({ chatId, since: z.string() }),
    answer: workSchema,
  },
  receiveChat: {
    payload: z.object({
      chat: movedChatSchema,
      files: z.array(sentFileSchema),
      place: projectPlaceSchema.optional(),
      work: workSchema.optional(),
      /** Whether its agent was at work, and goes on there. */
      goesOn: z.boolean(),
    }),
    answer: z.object({ chatId }),
  },
  /**
   * Calls a move off when nobody heard whether the chat got there, unless it
   * did. From then on it doesn't come in anymore, so only one computer has it.
   */
  callOffMove: {
    payload: z.object({ moveId: z.string(), chatId }),
    answer: z.object({ chatId: chatId.nullable() }),
  },
} as const

export type Requests = typeof requests
export type Method = keyof Requests
export type Payload<M extends Method> = z.output<Requests[M]["payload"]>
export type Answer<M extends Method> = z.output<Requests[M]["answer"]>
