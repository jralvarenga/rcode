import { useShallow } from "zustand/react/shallow"

import { useChatStore } from "@/lib/chat/store"
import type { AgentId, Conversation, Prompt, TurnStatus } from "@/models/chat"

/** What a chat's page shows of it, apart from its messages. */
export type ChatHead = Pick<
  Conversation,
  | "sideOf"
  | "folder"
  | "worktree"
  | "branch"
  | "comparison"
  | "movedTo"
  | "away"
  | "limit"
  | "context"
> & {
  /** How many messages it has. */
  turnCount: number
  /** How its last message stands. */
  status: TurnStatus | undefined
  /** The agent of its last message. */
  lastAgent: AgentId | undefined
  /** The last message the person or another agent sent. */
  lastPrompt: Prompt | undefined
}

/**
 * Reads what a chat's page shows of a chat apart from its messages, so the page
 * doesn't render again for every word an agent streams. Undefined until the
 * chat's first message is sent.
 */
export function useChatHead(chatId: string): ChatHead | undefined {
  return useChatStore(useShallow(({ chats }) => readHead(chats[chatId])))
}

/** The fields of a chat its page shows, each with its own identity. */
export function readHead(chat: Conversation | undefined): ChatHead | undefined {
  if (!chat) return undefined
  const { sideOf, folder, worktree, branch, comparison, movedTo } = chat
  const { away, limit, context, turns } = chat
  const last = turns.at(-1)
  return {
    sideOf,
    folder,
    worktree,
    branch,
    comparison,
    movedTo,
    away,
    limit,
    context,
    turnCount: turns.length,
    status: last?.status,
    lastAgent: last?.model.agent,
    lastPrompt: turns.findLast(({ prompt }) => prompt)?.prompt,
  }
}
