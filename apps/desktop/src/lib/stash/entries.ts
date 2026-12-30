import { z } from "zod"

import { maxAttachments } from "@/lib/chat/attachments"
import {
  isSameMention,
  splitTokens,
  toReference,
  withoutModes,
} from "@/lib/chat/mentions"
import type { Draft, Mention } from "@/models/chat"
import type { LineComment } from "@/models/line-comment"
import { type StashEntry, stashEntrySchema } from "@/models/stash"

/** At most this many are kept. Nothing is ever dropped to make room. */
export const MAX_STASHED = 100

const SNIPPET_LENGTH = 90

/** The chat id its files are kept under, apart from every real chat. */
export function stashOwner(id: string): string {
  return `stash-${id}`
}

/**
 * Reads what was kept. One entry this version can't read is left out, never
 * the whole stash.
 */
export function readStash(raw: string | null): StashEntry[] {
  if (!raw) return []
  try {
    const kept = z
      .object({ entries: z.array(z.unknown()) })
      .parse(JSON.parse(raw))
    return kept.entries.flatMap((entry) => {
      const read = stashEntrySchema.safeParse(entry)
      return read.success ? [read.data] : []
    })
  } catch {
    return []
  }
}

/** What is written to storage, without the files' contents or previews. */
export function writeStash(entries: readonly StashEntry[]): string {
  return JSON.stringify({
    entries: entries.map((entry) => ({
      ...entry,
      attachments: entry.attachments.map(
        ({ id, chatId, name, size, type, kind, saved, capture }) => ({
          id,
          chatId,
          name,
          size,
          type,
          kind,
          saved,
          capture,
        })
      ),
    })),
  })
}

/** The text with references as they read when sent, its lines kept. */
export function stashLines(
  entry: Pick<StashEntry, "text" | "mentions">
): string {
  return splitTokens(entry.text, entry.mentions ?? [])
    .map(({ text, mention }) =>
      mention
        ? mention.kind === "mode"
          ? mention.name
          : toReference(mention)
        : text
    )
    .join("")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** The text as one line. */
export function stashText(
  entry: Pick<StashEntry, "text" | "mentions">
): string {
  return stashLines(entry).replace(/\s+/g, " ")
}

/** One short line that names an entry in the list. */
export function stashSnippet(entry: StashEntry): string {
  const text = stashText(entry)
  if (text) {
    return text.length > SNIPPET_LENGTH
      ? `${text.slice(0, SNIPPET_LENGTH).trimEnd()}…`
      : text
  }
  const files = entry.attachments.length
  const comments = entry.lineComments?.length ?? 0
  if (files && comments) return `${files + comments} attachments`
  if (comments)
    return comments === 1 ? "1 line comment" : `${comments} line comments`
  return files === 1 ? "1 file" : `${files} files`
}

/** Whether an entry has every word of a search, without capitals. */
export function matchesStash(entry: StashEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const haystack = [
    stashText(entry),
    ...entry.attachments.map(({ name }) => name),
    ...(entry.lineComments ?? []).map(({ path }) => path),
  ]
    .join(" ")
    .toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/** How many files a draft can't take of an entry, past the limit per message. */
export function filesOver(draft: Draft | undefined, entry: StashEntry): number {
  const held = draft?.attachments.length ?? 0
  return Math.max(0, held + entry.attachments.length - maxAttachments)
}

type Restored = Pick<Draft, "text" | "mentions" | "lineComments">

/**
 * What a draft holds once an entry comes back into it. What was written
 * stays first, and the entry follows after a blank line. A message only has
 * one mode, so the draft's wins.
 */
export function mergeStash(
  draft: Pick<Draft, "text" | "mentions" | "lineComments"> | undefined,
  entry: StashEntry
): Restored {
  const current = draft?.text ?? ""
  const held = draft?.mentions ?? []
  const hasMode = held.some(
    (mention) =>
      mention.kind === "mode" &&
      splitTokens(current, [mention]).some((piece) => piece.mention)
  )
  const added = hasMode
    ? withoutModes(entry.text, entry.mentions ?? [])
    : entry.text
  const text = current.trim() ? `${current.trimEnd()}\n\n${added}` : added
  const mentions = [...held]
  for (const mention of entry.mentions ?? []) {
    if (!mentions.some((known) => isSameMention(known, mention))) {
      mentions.push(mention)
    }
  }
  const comments: LineComment[] = [...(draft?.lineComments ?? [])]
  for (const comment of entry.lineComments ?? []) {
    if (!comments.some(({ id }) => id === comment.id)) comments.push(comment)
  }
  return {
    text,
    mentions: mentions.length ? (mentions satisfies Mention[]) : undefined,
    lineComments: comments.length ? comments : undefined,
  }
}
