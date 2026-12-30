import { changeDraft, takeDraft } from "@/lib/chat/drafts"
import { flushHistory } from "@/lib/chat/history"
import { endSession, receiveChat, toTitle } from "@/lib/chat/store"
import { keepTab } from "@/lib/chat/tabs"
import { HERE } from "@/lib/computers/balance"
import { askComputer, fetchComputers } from "@/lib/computers/commands"
import { packFiles } from "@/lib/computers/files"
import type { Draft, Prompt } from "@/models/chat"
import type { SentFile } from "@/models/computer"

type RemoteStart = NonNullable<Draft["remoteStart"]>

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
  { computer, place, prompt, pullRequest, issue, isAutomatic }: RemoteStart,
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
    isAutomatic,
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

/**
 * Gives a draft back to this computer, when it's sure that its chat didn't
 * start on the other one. Returns whether it did. A computer that was
 * forgotten can't be asked anymore, so it never holds a draft.
 */
export async function bringDraftBack(
  chatId: string,
  { computer, prompt }: RemoteStart
): Promise<boolean> {
  const computers = await fetchComputers()
  if (computers.some(({ id }) => id === computer.id)) {
    const { isStarted } = await askComputer(computer.id, "findProjectChat", {
      chatId,
      promptId: prompt.id,
    })
    if (isStarted) return false
  }
  changeDraft(chatId, { remoteStart: undefined, computerId: HERE })
  await flushHistory()
  return true
}
