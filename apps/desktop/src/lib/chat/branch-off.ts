import { readAttachment, saveAttachment } from "@/lib/agents/session"
import { settleSubagents } from "@/lib/chat/events"
import { useChatStore } from "@/lib/chat/store"
import type { ChatAttachment, ChatTurn, Conversation } from "@/models/chat"

/** First, since the sidebar and the tabs cut off the end of a title. */
const PREFIX = "Branch: "

/**
 * Starts a new chat with a copy of everything up to a reply, that one included,
 * and returns its id. The chat it comes from isn't touched. Both work in the
 * same checkout, and the new one's agent is told what was said with its first
 * message.
 */
export async function branchOff(
  chatId: string,
  turnId: string
): Promise<string | undefined> {
  const chat = useChatStore.getState().chats[chatId]
  const index = chat?.turns.findIndex(({ id }) => id === turnId) ?? -1
  if (!chat || chat.turns[index]?.status === "running" || index < 0) {
    return undefined
  }
  const id = crypto.randomUUID()
  const turns = await Promise.all(
    chat.turns.slice(0, index + 1).map((turn) => copyTurn(turn, id))
  )
  const now = new Date()
  const { title, folder, worktree, branch, newWorktree } = chat
  const branched: Conversation = {
    id,
    title: title.startsWith(PREFIX) ? title : PREFIX + title,
    folder,
    worktree,
    branch,
    newWorktree,
    updatedAt: now,
    // Its branch's pull request can be merged already, which would settle it.
    unsettledAt: now,
    branchedFrom: { chatId, title, turnId: turns.at(-1)?.id ?? "" },
    turns,
    queue: [],
    requests: [],
  }
  useChatStore.setState(({ chats }) => ({
    // Subagents that still work report to the other chat.
    chats: { ...chats, [id]: settleSubagents(branched, now.getTime()) },
  }))
  return id
}

/** Copies a turn with ids of its own, since tasks and tabs find turns by id. */
export async function copyTurn(
  turn: ChatTurn,
  chatId: string
): Promise<ChatTurn> {
  const id = crypto.randomUUID()
  const { prompt } = turn
  return {
    ...turn,
    id,
    // The work is in the project's knowledge already, from the first chat.
    record: { skip: true },
    prompt: prompt && {
      ...prompt,
      id,
      attachments: await Promise.all(
        prompt.attachments.map((file) => copyFile(file, chatId))
      ),
    },
  }
}

/** Copies a file to another chat, so deleting either one leaves the other's. */
export async function copyFile(
  attachment: ChatAttachment,
  chatId: string
): Promise<ChatAttachment> {
  const { name, size, type, kind, saved } = attachment
  const copy = { id: crypto.randomUUID(), chatId, name, size, type, kind }
  try {
    const file =
      attachment.file ??
      (saved &&
        new File([await readAttachment(attachment.chatId, saved)], name, {
          type,
        }))
    if (!file) return copy
    return { ...copy, saved: await saveAttachment(chatId, file) }
  } catch {
    // One that is gone still shows by its name, as in the first chat.
    return copy
  }
}
