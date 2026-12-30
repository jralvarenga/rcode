import { copyFile } from "@/lib/chat/attachments"
import { comparedWorkspace } from "@/lib/chat/comparison"
import { linkIssue, linkPullRequest } from "@/lib/chat/organize"
import { startChat, toTitle } from "@/lib/chat/store"
import { keepTab } from "@/lib/chat/tabs"
import { showError } from "@/lib/errors"
import type {
  ChatAttachment,
  Comparison,
  ModelChoice,
  Prompt,
  Workspace,
} from "@/models/chat"

interface ComparedPrompt {
  /** The chat that opens, which keeps the files that were attached. */
  chatId: string
  folder: string | undefined
  /** The checkout chosen in New chat. Each chat gets a worktree of its own. */
  workspace: Workspace | undefined
  /** What goes to every model, the same in each chat. */
  prompt: Omit<Prompt, "id" | "model" | "effort">
  models: readonly ModelChoice[]
  /** The pull request it's about, linked to every chat once it's there. */
  pullRequest?: string
  /** The issue the chats are about, linked to each. */
  issue?: string
}

/**
 * Sends one prompt to several models at once, each in an ordinary chat of its
 * own that knows the others, and returns their ids, the one that opens first.
 * The others work in the background, with a copy of each file. One that can't
 * start fails alone, never holding back the rest.
 */
export function sendToModels({
  chatId,
  folder,
  workspace,
  prompt,
  models,
  pullRequest,
  issue,
}: ComparedPrompt): string[] {
  const ids = models.map((_, index) =>
    index === 0 ? chatId : crypto.randomUUID()
  )
  const comparison: Comparison = {
    id: crypto.randomUUID(),
    chats: models.map(({ model }, index) => ({
      chatId: ids[index] ?? chatId,
      agent: model.agent,
      model: model.name,
    })),
  }
  const place = folder ? comparedWorkspace(workspace) : undefined

  function begin(
    id: string,
    { model, effort }: ModelChoice,
    attachments: ChatAttachment[]
  ): void {
    try {
      startChat({
        chatId: id,
        // The model goes first, so the chats and their branches tell apart.
        title: `${model.name}: ${toTitle(prompt)}`,
        folder,
        workspace: place,
        comparison,
        prompt: {
          ...prompt,
          id: crypto.randomUUID(),
          attachments,
          model,
          effort,
        },
      })
      if (pullRequest) linkPullRequest(id, pullRequest)
      if (issue) linkIssue(id, issue)
    } catch {
      showError(`Couldn’t start ${model.name}.`)
    }
  }

  // A chat being worked in is kept, like an edited file in VS Code.
  keepTab(chatId)
  models.forEach((choice, index) => {
    const id = ids[index]
    if (!id) return
    if (id === chatId) {
      begin(id, choice, prompt.attachments)
      return
    }
    // A failed copy keeps its name, and that chat says what is missing.
    void Promise.all(
      prompt.attachments.map((attachment) => copyFile(attachment, id))
    ).then((copies) => begin(id, choice, copies))
  })
  return ids
}
