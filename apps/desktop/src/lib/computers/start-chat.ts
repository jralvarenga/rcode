import { takeDraft } from "@/lib/chat/drafts"
import { flushHistory } from "@/lib/chat/history"
import { endSession, receiveChat, toTitle } from "@/lib/chat/store"
import { keepTab } from "@/lib/chat/tabs"
import { askComputer } from "@/lib/computers/commands"
import { packFiles } from "@/lib/computers/files"
import type { Draft, Prompt } from "@/models/chat"
import type { SentFile } from "@/models/computer"

/** Checks that every attachment can travel before assigning the dispatch. */
export async function packProjectPrompt(prompt: Prompt): Promise<SentFile[]> {
  const files = await packFiles([prompt])
  if (files.length !== prompt.attachments.length) {
    throw new Error(
      "Some attachments couldn’t be copied to the other computer."
    )
  }
  return files
}

/** Sends a saved dispatch to its only destination, and leaves a link here. */
export async function dispatchProjectChat(
  chatId: string,
  folder: string | undefined,
  {
    computer,
    place,
    prompt,
    pullRequest,
    issue,
  }: NonNullable<Draft["remoteStart"]>,
  prepared?: SentFile[]
): Promise<void> {
  await flushHistory()
  const files = prepared ?? (await packProjectPrompt(prompt))
  endSession(chatId)
  const there = await askComputer(computer.id, "startProjectChat", {
    chatId,
    place,
    prompt,
    files,
    pullRequest,
    issue,
  })
  keepTab(chatId)
  receiveChat(
    {
      id: chatId,
      folder,
      title: toTitle(prompt),
      movedTo: { ...computer, chatId: there.chatId },
      updatedAt: new Date(),
      askedAt: new Date(),
      turns: [],
      queue: [],
      requests: [],
    },
    { goesOn: false, isNewWorktree: false }
  )
  // If saving the link fails, the draft still brings the same dispatch back.
  await flushHistory()
  takeDraft(chatId)
  await flushHistory()
}
