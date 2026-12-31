import { isPartOfAnother } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"
import { type ChatGroup, GROUP_NAME_LENGTH } from "@/models/chat-group"
import type { ListedProject } from "@/models/project"

/**
 * One line of the sidebar's list: a chat, or a group or project with its
 * chats. The chats of no project come under one without a `project`.
 */
export type ChatEntry =
  | { kind: "chat"; chat: ListedChat }
  | { kind: "group"; group: ChatGroup; chats: ListedChat[] }
  | { kind: "project"; project?: ListedProject; chats: ListedChat[] }

/**
 * A typed group name as one line, within the length limit, or `undefined` when
 * nothing is left. Follows T3 Code's `threadGroupName`.
 */
export function groupName(raw: string): string | undefined {
  const name = Array.from(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: they're what it takes out.
    raw.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim()
  )
    .slice(0, GROUP_NAME_LENGTH)
    .join("")
    .trim()
  return name || undefined
}

/**
 * Whether a chat can be in a group. Tasks and side chats show in their chat,
 * and a draft isn't a chat yet, so none of them can.
 */
export function canJoinGroup(
  chat: Pick<ListedChat, "delegation" | "sideOf" | "isUnsent">
): boolean {
  return !isPartOfAnother(chat) && !chat.isUnsent
}

/** Whether a chat shows in one of these groups. */
export function isInGroup(
  chat: ListedChat,
  groups: readonly ChatGroup[]
): boolean {
  return canJoinGroup(chat) && groups.some(({ id }) => id === chat.groupId)
}

/** The groups in their order. */
export function sortGroups(groups: readonly ChatGroup[]): ChatGroup[] {
  return groups.toSorted(
    (a, b) => a.order - b.order || a.createdAt - b.createdAt
  )
}

/** Where a new group goes: after the others. */
export function nextOrder(groups: readonly ChatGroup[]): number {
  return Math.max(0, ...groups.map(({ order }) => order + 1))
}

/**
 * Moves a group to `index` among the groups, and numbers them all again. The
 * groups whose order changed are the ones to save.
 */
export function reorderGroups(
  groups: readonly ChatGroup[],
  id: string,
  index: number
): ChatGroup[] {
  const sorted = sortGroups(groups)
  const from = sorted.findIndex((group) => group.id === id)
  const moved = sorted[from]
  if (!moved) return []
  const rest = sorted.filter((group) => group.id !== id)
  const to = Math.max(0, Math.min(index, rest.length))
  rest.splice(to, 0, moved)
  return rest.flatMap((group, order) =>
    group.order === order ? [] : [{ ...group, order }]
  )
}

/**
 * Lays out the sidebar's list of chats, which comes in its order, with the
 * groups as blocks. As in T3 Code, the groups go above the chats that are in
 * none, and a pinned chat keeps its whole group with the pinned: first the
 * groups with a pinned chat, then the pinned chats, then the other groups,
 * then the rest. A group without a chat in the list is left out, so the
 * snoozed, settled and archived chats keep their own places.
 */
export function arrangeChats(
  chats: readonly ListedChat[],
  groups: readonly ChatGroup[]
): Exclude<ChatEntry, { kind: "project" }>[] {
  const known = new Map(groups.map((group) => [group.id, group]))
  const members = new Map<string, ListedChat[]>()
  const loose: ListedChat[] = []
  for (const chat of chats) {
    const group = chat.groupId && known.get(chat.groupId)
    if (!group || !canJoinGroup(chat)) {
      loose.push(chat)
      continue
    }
    members.set(group.id, [...(members.get(group.id) ?? []), chat])
  }
  const blocks = sortGroups(groups).flatMap((group) => {
    const chats = members.get(group.id)
    return chats ? [{ kind: "group" as const, group, chats }] : []
  })
  const isPinned = ({ chats }: { chats: ListedChat[] }) =>
    chats.some(({ isPinned }) => isPinned)
  const toEntry = (chat: ListedChat) => ({ kind: "chat" as const, chat })
  return [
    ...blocks.filter(isPinned),
    ...loose.filter(({ isPinned }) => isPinned).map(toEntry),
    ...blocks.filter((block) => !isPinned(block)),
    ...loose.filter(({ isPinned }) => !isPinned).map(toEntry),
  ]
}

/**
 * Lays out the list like `arrangeChats`, with the chats that are neither
 * pinned nor in a group under their project. The projects go in the order of
 * their first chats, and the chats of none come last. A project without a chat
 * in the list is left out.
 */
export function arrangeByProject(
  chats: readonly ListedChat[],
  groups: readonly ChatGroup[],
  projects: readonly ListedProject[]
): ChatEntry[] {
  const projectOf = new Map(
    projects.flatMap((project) =>
      project.recentChats.map(({ id }) => [id, project] as const)
    )
  )
  const above: ChatEntry[] = []
  const members = new Map<ListedProject | undefined, ListedChat[]>()
  for (const entry of arrangeChats(chats, groups)) {
    if (entry.kind !== "chat" || entry.chat.isPinned) {
      above.push(entry)
      continue
    }
    const project = projectOf.get(entry.chat.id)
    members.set(project, [...(members.get(project) ?? []), entry.chat])
  }
  const alone = members.get(undefined)
  members.delete(undefined)
  return [
    ...above,
    ...[...members].map(([project, chats]) => ({
      kind: "project" as const,
      project,
      chats,
    })),
    ...(alone ? [{ kind: "project" as const, chats: alone }] : []),
  ]
}

/** The chats of a list, in the order it shows them. */
export function entryChats(entries: readonly ChatEntry[]): ListedChat[] {
  return entries.flatMap((entry) =>
    entry.kind === "chat" ? [entry.chat] : entry.chats
  )
}
