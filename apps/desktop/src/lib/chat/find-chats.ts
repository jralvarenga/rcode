import { listChats } from "@/lib/chat/list"
import { foldText, scoreFields, searchWords } from "@/lib/palette/match"
import type { ListedChat } from "@/models/chat"

/**
 * The chats lists show that aren't archived, the latest first. Tasks and side
 * chats are part of another one.
 */
export function listReadable(exceptId?: string): ListedChat[] {
  return listChats()
    .filter(
      ({ id, archivedAt, delegation, sideOf }) =>
        id !== exceptId && !archivedAt && !delegation && !sideOf
    )
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
}

/**
 * Finds the chats whose title has every word of a query: those that start with
 * it first, and then the latest. An empty query finds none.
 */
export function findByTitle(
  chats: readonly ListedChat[],
  query: string
): ListedChat[] {
  const wanted = foldText(query).trim()
  if (!wanted) return []
  const startsWith = ({ title }: ListedChat) =>
    foldText(title).startsWith(wanted)
  return chats
    .filter(({ title }) => hasWords([title], wanted))
    .sort((a, b) => Number(startsWith(b)) - Number(startsWith(a)))
}

/** Whether some texts have every word of a query between them, in any order. */
export function hasWords(
  texts: readonly (string | undefined)[],
  query: string
): boolean {
  const words = searchWords(query)
  const fields = texts.map((text) => ({ text, weight: 1 }))
  return !words.length || scoreFields(fields, words) > 0
}
