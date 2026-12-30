import { copyFile, discardAttachment } from "@/lib/chat/attachments"
import { copyTurn } from "@/lib/chat/branch-off"
import { isWritten } from "@/lib/chat/drafts"
import { settleSubagents } from "@/lib/chat/events"
import { deleteChat } from "@/lib/chat/organize"
import { sendPrompt, useChatStore } from "@/lib/chat/store"
import { pastedSecrets } from "@/lib/secrets/pasted"
import {
  SIDE_TITLE,
  settleTurn,
  sideChatsOf,
  sideContext,
} from "@/lib/side-chats/context"
import type { Conversation, Prompt } from "@/models/chat"

/** Whether nothing was sent, or is being written, in a side chat. */
export function isUnusedSide(id: string): boolean {
  const { chats, saved, drafts } = useChatStore.getState()
  const chat = chats[id]
  const isSent = chat ? chat.turns.length > 0 : Boolean(saved[id]?.status)
  return !isSent && !isWritten(drafts[id]) && !pastedSecrets(id).length
}

/**
 * Opens a side chat of a chat and returns its id: a chat of its own, with the
 * same checkout, model and access, whose agent knows the chat up to here. The
 * chat and its agent never hear of it. One that wasn't used yet is used first.
 */
export function startSideChat(chatId: string): string | undefined {
  const state = useChatStore.getState()
  const chat = state.chats[chatId]
  if (!chat?.turns.length || chat.newWorktree || chat.sideOf) return undefined
  const unused = sideChatsOf(state, chatId).find(
    ({ id, archivedAt }) => state.chats[id] && !archivedAt && isUnusedSide(id)
  )
  const id = unused?.id ?? crypto.randomUUID()
  const { folder, worktree, branch } = chat
  const side: Conversation = {
    id,
    title: SIDE_TITLE,
    folder,
    worktree,
    branch,
    updatedAt: new Date(),
    sideOf: { chatId, turnId: chat.turns.at(-1)?.id },
    turns: [],
    queue: [],
    requests: [],
  }
  useChatStore.setState(({ chats }) => ({ chats: { ...chats, [id]: side } }))
  return id
}

/**
 * Opens a side chat with a first message (`/btw <question>`) and returns its
 * id. The message's files move to it.
 */
export function askSideChat(
  chatId: string,
  prompt: Omit<Prompt, "id">
): string | undefined {
  const id = startSideChat(chatId)
  if (!id) return undefined
  const send = (attachments: Prompt["attachments"]) =>
    sendPrompt(id, useChatStore.getState().chats[id]?.folder, {
      ...prompt,
      id: crypto.randomUUID(),
      attachments,
    })
  const { attachments } = prompt
  if (!attachments.length) {
    send([])
    return id
  }
  void Promise.all(attachments.map((file) => copyFile(file, id))).then(
    (copies) => {
      // It was deleted on the way.
      if (useChatStore.getState().chats[id]) send(copies)
      for (const file of attachments) discardAttachment(file)
    }
  )
  return id
}

/**
 * Turns a side chat into an ordinary one, which starts with the chat up to
 * where it was asked. Its agent goes on, since it knew that already.
 */
export async function keepSideChat(id: string): Promise<void> {
  const { chats } = useChatStore.getState()
  const side = chats[id]
  if (!side?.sideOf || side.turns.at(-1)?.status === "running") return
  const { chatId } = side.sideOf
  const now = new Date()
  const before = await Promise.all(
    sideContext(side, chats).map((turn) =>
      copyTurn(settleTurn(turn, now.getTime()), id)
    )
  )
  const turnId = before.at(-1)?.id
  useChatStore.setState(({ chats }) => {
    const latest = chats[id]
    if (!latest?.sideOf) return {}
    const kept: Conversation = {
      ...latest,
      sideOf: undefined,
      updatedAt: now,
      // Its branch's pull request can be merged already, which would settle it.
      unsettledAt: now,
      branchedFrom: turnId
        ? { chatId, title: chats[chatId]?.title ?? SIDE_TITLE, turnId }
        : undefined,
      turns: [...before, ...latest.turns],
    }
    return { chats: { ...chats, [id]: settleSubagents(kept, now.getTime()) } }
  })
}

/** Deletes the side chats among these that were never used. */
export function dropUnusedSides(ids: readonly string[]): void {
  const { chats, saved } = useChatStore.getState()
  for (const id of ids) {
    if ((chats[id] ?? saved[id])?.sideOf && isUnusedSide(id)) deleteChat(id)
  }
}
