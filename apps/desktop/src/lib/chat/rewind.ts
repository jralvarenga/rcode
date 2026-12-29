import { maxAttachments } from "@/lib/chat/attachments"
import {
  type CheckpointState,
  fetchCheckpointState,
  restoreCheckpoint,
} from "@/lib/chat/checkpoints"
import { changeDraft } from "@/lib/chat/drafts"
import { listChats } from "@/lib/chat/list"
import {
  modeMentions,
  splitReferences,
  toToken,
  withoutModes,
} from "@/lib/chat/mentions"
import { holdAgent, isRunning, restore, useChatStore } from "@/lib/chat/store"
import { cancelTasksFrom } from "@/lib/orchestration/runner"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ChatTurn, Conversation, Draft, Prompt } from "@/models/chat"

/** Whether the person wrote a message, and not a watch or another agent. */
export function isAsked(prompt: Prompt | undefined): prompt is Prompt {
  return Boolean(prompt && !prompt.watch && !prompt.sentBy)
}

/** The person's message that led to a reply, which can be a few turns before. */
export function findAsked(
  turns: readonly ChatTurn[],
  turnId: string
): ChatTurn | undefined {
  const index = turns.findIndex(({ id }) => id === turnId)
  return turns.slice(0, index + 1).findLast(({ prompt }) => isAsked(prompt))
}

/** Whether a chat's files can go back to before a message, or why not. */
export async function findCheckpoint(
  chat: Conversation,
  turnId: string
): Promise<CheckpointState> {
  if (!chat.worktree) return "mainCheckout"
  return fetchCheckpointState(
    chat.id,
    chat.worktree,
    turnId,
    otherWorkFolders(chat.id)
  )
}

/**
 * Where every other chat works, settled and archived ones too, since going back
 * would take their changes along. The tasks a chat handed out are part of it
 * once they're over.
 */
function otherWorkFolders(chatId: string): string[] {
  const folders = listChats()
    .filter(
      ({ id, delegation, activity }) =>
        id !== chatId && (delegation?.parentId !== chatId || activity)
    )
    .flatMap((chat) => workFolder(chat) ?? [])
  return [...new Set(folders)]
}

/**
 * Goes back to before a message, after T3 Code's "Edit from here". The message
 * and its files return to the composer, and everything after it leaves the
 * chat. With `rewindsFiles`, the worktree's files go back as well, and when they
 * can't, nothing changes.
 */
export async function rewind(
  chatId: string,
  turnId: string,
  rewindsFiles: boolean
): Promise<void> {
  const find = () => {
    const { chats, drafts } = useChatStore.getState()
    const chat = chats[chatId]
    const prompt = chat?.turns.find(({ id }) => id === turnId)?.prompt
    return { chat, prompt, draft: drafts[chatId] }
  }
  const { chat, prompt, draft } = find()
  if (!chat || !prompt || chat.away) return
  if (isRunning(chat)) throw new Error("Stop the agent first.")
  const files = (draft?.attachments.length ?? 0) + prompt.attachments.length
  if (files > maxAttachments) {
    throw new Error(
      "Take some files out of the composer first, to make room for this message’s."
    )
  }
  await holdAgent(chatId, async () => {
    if (rewindsFiles) {
      if (!chat.worktree) throw new Error("This chat has no worktree.")
      const others = otherWorkFolders(chatId)
      await restoreCheckpoint(chatId, chat.worktree, turnId, others)
    }
    // Their answers would wake an agent that never handed them out.
    cancelTasksFrom(chatId, turnId)
    // A copy of a file can have been noted meanwhile.
    const { prompt: sent = prompt, draft } = find()
    restore(chatId, turnId, sent.attachments)
    changeDraft(chatId, toDraft(sent, draft))
  })
}

/** What the composer holds once a sent message is back in it. */
export function toDraft(
  {
    text,
    mode,
    mentions = [],
    attachments,
    lineComments = [],
    model,
    effort,
  }: Prompt,
  draft: Draft | undefined
): Partial<Draft> {
  const body = splitReferences(text, mentions)
    .map(({ text, mention }) => (mention ? toToken(mention) : text))
    .join("")
  const picked = mode ? [modeMentions[mode]] : []
  const message = [...picked.map(toToken), body].filter(Boolean).join(" ")
  const known = draft?.mentions ?? []
  const comments = [...lineComments, ...(draft?.lineComments ?? [])]
  // A message has one mode, and the one that comes back keeps its own.
  const written = mode
    ? withoutModes(draft?.text ?? "", known)
    : (draft?.text ?? "")
  return {
    text: [message, written.trim()].filter(Boolean).join("\n\n"),
    mentions: [...picked, ...mentions, ...known],
    attachments: [...attachments, ...(draft?.attachments ?? [])],
    ...(comments.length ? { lineComments: comments } : {}),
    // Without any message left, nothing else says which one the chat uses.
    ...(draft?.model ? {} : { model, effort }),
  }
}
