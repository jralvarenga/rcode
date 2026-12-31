import { useShallow } from "zustand/react/shallow"

import { isWritten } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import type { Draft } from "@/models/chat"

/** What a chat's page needs of its draft, apart from the text being typed. */
export type DraftHead = Omit<Draft, "text" | "mentions" | "updatedAt"> & {
  /** Whether anything but spaces is written. */
  hasText: boolean
  /** Whether it holds anything worth keeping. */
  isWritten: boolean
}

/**
 * Reads a chat's draft without its text, so typing only renders the composer
 * that shows it. Read the text from the store when it's sent.
 */
export function useDraftHead(chatId: string): DraftHead | undefined {
  return useChatStore(useShallow(({ drafts }) => readDraftHead(drafts[chatId])))
}

/** The fields of a draft, each with its own identity, and what its text says. */
export function readDraftHead(draft: Draft | undefined): DraftHead | undefined {
  if (!draft) return undefined
  const { text, mentions: _, updatedAt: __, ...rest } = draft
  return { ...rest, hasText: Boolean(text.trim()), isWritten: isWritten(draft) }
}
