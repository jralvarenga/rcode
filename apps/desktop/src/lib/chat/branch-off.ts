import { copyFile } from "@/lib/chat/attachments"
import { settleSubagents } from "@/lib/chat/events"
import { useChatStore } from "@/lib/chat/store"
import { settleTurn, sideContext } from "@/lib/side-chats/context"
import type { ChatTurn, Conversation } from "@/models/chat"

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
  const now = new Date()
  // A side chat's own messages make no sense without the chat they're about.
  const before = sideContext(chat, useChatStore.getState().chats)
  const turns = await Promise.all(
    [...before, ...chat.turns.slice(0, index + 1)].map((turn) =>
      copyTurn(settleTurn(turn, now.getTime()), id)
    )
  )
  const { title, folder, worktree, branch, newWorktree } = chat
  const { groupId, projectMoves } = chat
  const branched: Conversation = {
    id,
    title: title.startsWith(PREFIX) ? title : PREFIX + title,
    folder,
    worktree,
    branch,
    newWorktree,
    // Its copies of replies from before a move can't be undone either.
    projectMoves,
    groupId,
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
