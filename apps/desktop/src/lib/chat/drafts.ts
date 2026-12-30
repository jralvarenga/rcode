import {
  createAttachment,
  discardAttachment,
  maxAttachmentBytes,
  maxAttachments,
} from "@/lib/chat/attachments"
import { usePreferences } from "@/lib/chat/preferences"
import { isSamePullRequest } from "@/lib/chat/pull-request-links"
import { keepFile, useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { isSameIssue } from "@/lib/issues/links"
import type { ChatAttachment, Draft, WindowCaptureSource } from "@/models/chat"
import type { LineComment } from "@/models/line-comment"

/** Returns whether a draft holds anything worth keeping. */
export function isWritten(draft: Draft | undefined): draft is Draft {
  return Boolean(
    draft?.remoteStart ||
      draft?.text.trim() ||
      draft?.attachments.length ||
      draft?.lineComments?.length
  )
}

/** The chat that was started about a pull request and not sent yet. */
export function findPullRequestDraft(url: string): string | undefined {
  const { chats, saved, drafts } = useChatStore.getState()
  return Object.keys(drafts).find((id) => {
    const draft = drafts[id]
    return (
      !chats[id] &&
      !saved[id] &&
      isWritten(draft) &&
      draft.pullRequest !== undefined &&
      isSamePullRequest(draft.pullRequest, url)
    )
  })
}

/** The chat that was started about an issue and not sent yet. */
export function findIssueDraft(url: string): string | undefined {
  const { chats, saved, drafts } = useChatStore.getState()
  return Object.keys(drafts).find((id) => {
    const draft = drafts[id]
    return (
      !chats[id] &&
      !saved[id] &&
      isWritten(draft) &&
      draft.issue !== undefined &&
      isSameIssue(draft.issue, url)
    )
  })
}

/** Changes what is written in a chat, or the choices made for it. */
export function changeDraft(
  chatId: string,
  change: Partial<Omit<Draft, "updatedAt">>
): void {
  // Another folder has worktrees of its own.
  if ("folder" in change && !change.workspace) {
    const folder = useChatStore.getState().drafts[chatId]?.folder
    if (folder !== change.folder)
      change = { ...change, workspace: undefined, computerId: undefined }
  }
  useChatStore.setState(({ drafts }) => {
    const draft = drafts[chatId] ?? {
      text: "",
      attachments: [],
      folder: usePreferences.getState().folder,
      updatedAt: Date.now(),
    }
    const isEdit =
      Boolean(change.attachments ?? change.lineComments) ||
      change.text !== undefined
    const updatedAt = isEdit ? Date.now() : draft.updatedAt
    return {
      drafts: { ...drafts, [chatId]: { ...draft, ...change, updatedAt } },
    }
  })
}

function getFiles(chatId: string): ChatAttachment[] {
  return useChatStore.getState().drafts[chatId]?.attachments ?? []
}

/** Choosing a file again gives another object for it. */
function isSameFile(known: File | undefined, file: File): boolean {
  return (
    known?.name === file.name &&
    known.size === file.size &&
    known.lastModified === file.lastModified &&
    known.webkitRelativePath === file.webkitRelativePath
  )
}

/** Attaches valid, distinct files, and says why others were left out. */
export function addDraftFiles(
  chatId: string,
  files: readonly File[],
  hasFolder = false,
  capture?: WindowCaptureSource
): ChatAttachment | undefined {
  const next = [...getFiles(chatId)]
  const added: ChatAttachment[] = []
  const issues = new Set<string>()
  if (hasFolder) issues.add("Attach individual files, not folders.")
  for (const file of files) {
    if (next.some((attachment) => isSameFile(attachment.file, file))) continue
    if (file.size > maxAttachmentBytes) {
      issues.add("Files must be 20 MB or smaller.")
      continue
    }
    if (next.length >= maxAttachments) {
      issues.add("You can attach up to 10 files per message.")
      break
    }
    const attachment = { ...createAttachment(chatId, file), capture }
    next.push(attachment)
    added.push(attachment)
  }
  if (added.length) changeDraft(chatId, { attachments: next })
  // Sending tries again, and says so when it fails there too.
  for (const attachment of added) keepFile(attachment).catch(() => undefined)
  if (issues.size) showError([...issues].join(" "))
  return added[0]
}

export function removeDraftFile(chatId: string, id: string): void {
  const files = getFiles(chatId)
  const removed = files.find((file) => file.id === id)
  if (!removed) return
  changeDraft(chatId, { attachments: files.filter((file) => file !== removed) })
  discardAttachment(removed)
}

/** Adds lines someone commented on to what is written in a chat. */
export function addLineComment(chatId: string, comment: LineComment): void {
  const { lineComments = [] } = useChatStore.getState().drafts[chatId] ?? {}
  changeDraft(chatId, { lineComments: [...lineComments, comment] })
}

export function removeLineComment(chatId: string, id: string): void {
  const { lineComments = [] } = useChatStore.getState().drafts[chatId] ?? {}
  changeDraft(chatId, {
    lineComments: lineComments.filter((comment) => comment.id !== id),
  })
}

/** Empties a draft, handing its files to the message that takes them. */
export function takeDraft(chatId: string): ChatAttachment[] {
  const files = getFiles(chatId)
  changeDraft(chatId, {
    text: "",
    attachments: [],
    mentions: undefined,
    lineComments: undefined,
    pullRequest: undefined,
    issue: undefined,
    workspace: undefined,
    computerId: undefined,
    remoteStart: undefined,
  })
  return files
}

/** Gives `/` an empty chat again once its last one was sent. */
export function renewDraft(): void {
  const { chats, draftId } = useChatStore.getState()
  if (chats[draftId]) useChatStore.setState({ draftId: crypto.randomUUID() })
}

/** Gives `/` an empty chat. What was written there stays as a draft. */
export function startNewChat(): void {
  const { chats, drafts, draftId } = useChatStore.getState()
  // One emptied again is still a new chat, wherever its tab is.
  const draft = drafts[draftId]
  if (chats[draftId] || isWritten(drafts[draftId])) {
    useChatStore.setState({ draftId: crypto.randomUUID() })
  } else if (draft) {
    // It starts where a new one would, like in the folder just chosen.
    const { folder } = usePreferences.getState()
    useChatStore.setState({
      drafts: {
        ...drafts,
        [draftId]: {
          ...draft,
          folder,
          workspace: undefined,
          pullRequest: undefined,
          issue: undefined,
        },
      },
    })
  }
}
