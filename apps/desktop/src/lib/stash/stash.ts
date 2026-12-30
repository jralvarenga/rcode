import { create } from "zustand"

import { deleteAttachment, saveAttachment } from "@/lib/agents/session"
import {
  createAttachment,
  discardAttachment,
  readFile,
} from "@/lib/chat/attachments"
import { changeDraft, isWritten } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { sharedStorage } from "@/lib/host/shared-storage"
import { pastedSecrets } from "@/lib/secrets/pasted"
import {
  filesOver,
  MAX_STASHED,
  mergeStash,
  readStash,
  stashOwner,
  writeStash,
} from "@/lib/stash/entries"
import type { ChatAttachment } from "@/models/chat"
import type { StashEntry } from "@/models/stash"

/** Kept with the chats, so the app and a paired browser share it (FR-RM-4). */
export const STASH_KEY = "rcode-prompt-stash"

type State = {
  entries: StashEntry[]
  /** The chat whose stash menu is open. */
  menuFor?: string
}

function readKept(): StashEntry[] {
  try {
    const kept = sharedStorage.getItem(STASH_KEY)
    return readStash(typeof kept === "string" ? kept : null)
  } catch {
    return []
  }
}

/** The prompts put aside, the latest first. */
export const useStash = create<State>(() => ({ entries: readKept() }))

/** Reads the stash again, once what was kept with the chats is back. */
export function reloadStash(): void {
  useStash.setState({ entries: readKept() })
}

/**
 * Writes the stash, and only then shows it, so what storage refused is never
 * taken from a composer.
 */
function save(entries: StashEntry[]): boolean {
  try {
    sharedStorage.setItem(STASH_KEY, writeStash(entries))
  } catch (error) {
    console.warn("Couldn’t keep the stash:", error)
    return false
  }
  useStash.setState({ entries })
  return true
}

export function openStashMenu(chatId: string): void {
  useStash.setState({ menuFor: chatId })
}

export function closeStashMenu(): void {
  useStash.setState({ menuFor: undefined })
}

/** Deletes the files an entry kept. One that is gone already is just as good. */
function dropFiles(files: readonly ChatAttachment[]): void {
  for (const { chatId, saved } of files) {
    if (saved) deleteAttachment(chatId, saved).catch(() => undefined)
  }
}

/** Copies files to another owner, all or none. */
async function copyAll(
  files: readonly ChatAttachment[],
  owner: string
): Promise<ChatAttachment[]> {
  const copied = await Promise.allSettled(
    files.map(async (attachment) => {
      const file = await readFile(attachment)
      const saved = await saveAttachment(owner, file)
      return {
        ...createAttachment(owner, file),
        saved,
        capture: attachment.capture,
      }
    })
  )
  const made = copied.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : []
  )
  const failed = copied.find((result) => result.status === "rejected")
  if (failed?.status === "rejected") {
    for (const copy of made) discardAttachment(copy)
    throw failed.reason
  }
  return made
}

const busy = new Set<string>()

/**
 * What ⌘S does in a composer: puts its draft aside, files included, and
 * empties it. In an empty one, the only entry comes back, or the menu opens.
 */
export async function stashOrRestore(chatId: string): Promise<void> {
  const draft = useChatStore.getState().drafts[chatId]
  if (pastedSecrets(chatId).length) {
    showError(
      "Send them or remove them first. Keys only leave memory when a message is sent.",
      "Pasted keys can’t be stashed"
    )
    return
  }
  if (!isWritten(draft)) {
    const { entries } = useStash.getState()
    const only = entries.length === 1 ? entries[0] : undefined
    if (only) await restoreStash(chatId, only.id)
    else openStashMenu(chatId)
    return
  }
  await stashDraft(chatId)
}

/** Puts a chat's draft aside and empties its composer. */
export async function stashDraft(chatId: string): Promise<boolean> {
  const draft = useChatStore.getState().drafts[chatId]
  if (!isWritten(draft) || busy.has(chatId)) return false
  if (useStash.getState().entries.length >= MAX_STASHED) {
    showError(
      `It holds ${MAX_STASHED} prompts. Delete one to stash another.`,
      "The stash is full"
    )
    return false
  }
  busy.add(chatId)
  try {
    const id = crypto.randomUUID()
    let attachments: ChatAttachment[]
    try {
      attachments = await copyAll(draft.attachments, stashOwner(id))
    } catch (error) {
      showError(error, "Couldn’t stash the files")
      return false
    }
    const entry: StashEntry = {
      id,
      createdAt: Date.now(),
      text: draft.text,
      mentions: draft.mentions,
      attachments,
      lineComments: draft.lineComments,
    }
    if (!save([entry, ...useStash.getState().entries])) {
      dropFiles(attachments)
      showError(
        "There’s no room left to keep it. Delete some stashed prompts.",
        "Couldn’t stash the prompt"
      )
      return false
    }
    // Only what was stashed leaves: what was added meanwhile stays.
    const now = useChatStore.getState().drafts[chatId]
    const stashed = new Set(draft.attachments.map(({ id }) => id))
    const commented = new Set(draft.lineComments?.map(({ id }) => id))
    const isSameText = now?.text === draft.text
    changeDraft(chatId, {
      ...(isSameText ? { text: "", mentions: undefined } : {}),
      attachments: (now?.attachments ?? []).filter(
        ({ id }) => !stashed.has(id)
      ),
      lineComments: now?.lineComments?.filter(({ id }) => !commented.has(id)),
    })
    // A message sent while they were copied has the rest.
    for (const file of now?.attachments ?? []) {
      if (stashed.has(file.id)) discardAttachment(file)
    }
    return true
  } finally {
    busy.delete(chatId)
  }
}

/**
 * Brings an entry back into a chat's composer, after what is written there.
 * Its files are copied to the chat before the entry goes, so nothing is lost
 * when either step fails.
 */
export async function restoreStash(
  chatId: string,
  entryId: string
): Promise<boolean> {
  const entry = useStash.getState().entries.find(({ id }) => id === entryId)
  if (!entry || busy.has(chatId)) return false
  closeStashMenu()
  const over = filesOver(useChatStore.getState().drafts[chatId], entry)
  if (over) {
    showError(
      `A message takes up to 10 files. Remove ${over === 1 ? "one" : over} first.`,
      "No room for its files"
    )
    return false
  }
  busy.add(chatId)
  try {
    let attachments: ChatAttachment[]
    try {
      attachments = await copyAll(entry.attachments, chatId)
    } catch (error) {
      showError(error, "Couldn’t bring back its files")
      return false
    }
    const draft = useChatStore.getState().drafts[chatId]
    changeDraft(chatId, {
      ...mergeStash(draft, entry),
      attachments: [...(draft?.attachments ?? []), ...attachments],
    })
    const rest = useStash.getState().entries.filter(({ id }) => id !== entryId)
    if (save(rest)) dropFiles(entry.attachments)
    else {
      showError(
        "It’s in the composer, and may still be in the stash after a restart.",
        "Couldn’t take it out of the stash"
      )
    }
    return true
  } finally {
    busy.delete(chatId)
  }
}

/** Deletes an entry and its files. */
export function deleteStash(entryId: string): void {
  const { entries } = useStash.getState()
  const entry = entries.find(({ id }) => id === entryId)
  if (!entry) return
  if (!save(entries.filter(({ id }) => id !== entryId))) {
    showError("Storage refused the change.", "Couldn’t delete it")
    return
  }
  dropFiles(entry.attachments)
}
