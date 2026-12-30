import { z } from "zod"
import { useGroupStore } from "@/lib/chat/groups"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { useProjectStore } from "@/lib/projects/store"
import { planningChats } from "@/lib/remote/plan-mode"
import type { Choice, RemoteContext } from "@/lib/remote/threads"
import { agentIdSchema } from "@/models/agents/connection"
import type {
  Access,
  ChatModel,
  ChatSummary,
  Conversation,
} from "@/models/chat"
import type { ChatGroup } from "@/models/chat-group"
import { chatHeadsSchema, type RemoteHost } from "@/models/remote"

/** What a device chose for a chat's next message, before it's sent. */
export type NextChoice = {
  model?: ChatModel
  effort?: string
  access?: Access
}

const headModelSchema = z.object({ agent: agentIdSchema, cliId: z.string() })

let host: RemoteHost | undefined
let heads: RemoteContext["heads"] = new Map()
let choices: ReadonlyMap<string, NextChoice> = new Map()
let reading: Promise<void> | undefined
let isRead = false
let context: RemoteContext | undefined
/** The groups `context` was made from. */
let groupsOf: readonly ChatGroup[] | undefined

export function setHost(value: RemoteHost): void {
  host = value
  context = undefined
}

export function getHost(): RemoteHost {
  if (!host) throw new Error("rcode isn’t ready yet. Try again in a moment.")
  return host
}

/**
 * Reads how the chats that weren't opened end, once. Without it they're still
 * listed, only with less about them.
 */
export function readHeads(): Promise<void> {
  reading ??= callDesktop("chat_heads", {}, chatHeadsSchema)
    .then((found) => {
      heads = new Map(
        found.map((head) => [
          head.chatId,
          { ...head, choice: readChoice(head) },
        ])
      )
    })
    .catch(() => undefined)
    .then(() => {
      isRead = true
      context = undefined
    })
  return reading
}

function readChoice({
  model,
  effort,
  access,
}: z.infer<typeof chatHeadsSchema>[number]): Choice | undefined {
  if (!model) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(model)
  } catch {
    return undefined
  }
  const known = headModelSchema.safeParse(parsed)
  if (!known.success) return undefined
  return {
    model: known.data,
    effort: effort ?? undefined,
    access: access ?? "ask",
  }
}

/** Whether there is enough to list the chats. */
export function isReady(): boolean {
  return isRead && host !== undefined && useChatStore.getState().isListed
}

export function getChoice(chatId: string): NextChoice | undefined {
  return choices.get(chatId)
}

/** Keeps what a device chose until a message is sent with it. */
export function setChoice(
  chatId: string,
  choice: NextChoice | undefined
): void {
  const next = new Map(choices)
  if (choice) next.set(chatId, { ...next.get(chatId), ...choice })
  else next.delete(chatId)
  choices = next
}

/** What decides how chats look. It's the same object until any of it changes. */
export function getContext(): RemoteContext {
  const { projects } = useProjectStore.getState()
  const { groups: grouped } = useGroupStore.getState()
  const planning = planningChats(useChatStore.getState().drafts)
  const { newChatDefault, model, effort, access } = usePreferences.getState()
  const start = newChatDefault ?? { model, effort }
  const fallback: Choice = {
    model: start.model ?? { agent: "claude", cliId: "default" },
    effort: start.effort,
    access,
  }
  if (
    context?.projects === projects &&
    groupsOf === grouped &&
    context.heads === heads &&
    context.choices === choices &&
    context.planning === planning &&
    context.fallback.model.cliId === fallback.model.cliId &&
    context.fallback.effort === fallback.effort &&
    context.fallback.access === access
  ) {
    return context
  }
  groupsOf = grouped
  const groups = new Map(grouped.map((group) => [group.id, group]))
  context = {
    projects,
    home: host?.home ?? "",
    heads,
    choices,
    fallback,
    groups,
    planning,
  }
  return context
}

/** Every chat that was sent, with its messages when they were read. */
export function allChats(): (ChatSummary | Conversation)[] {
  const { chats, saved } = useChatStore.getState()
  return [
    ...Object.values(chats),
    ...Object.values(saved).filter(({ id }) => !chats[id]),
  ]
}
