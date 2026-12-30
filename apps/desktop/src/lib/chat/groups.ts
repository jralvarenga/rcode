import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"

import { changeChats } from "@/lib/chat/change-chats"
import {
  canJoinGroup,
  groupName,
  nextOrder,
  reorderGroups,
  sortGroups,
} from "@/lib/chat/grouping"
import { useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { type ChatGroup, chatGroupSchema } from "@/models/chat-group"
import type { ProjectColor } from "@/models/project"

type GroupStore = {
  /** In their order. */
  groups: ChatGroup[]
}

/** The sidebar's groups of chats (FR-CH-1), saved on this computer. */
export const useGroupStore = create<GroupStore>()(() => ({ groups: [] }))

/** Takes the groups that were saved. One that can't be read is left out. */
export function loadGroups(rows: readonly { data: string }[]): void {
  const groups = rows.flatMap(({ data }) => {
    try {
      const group = chatGroupSchema.safeParse(JSON.parse(data))
      return group.success ? [group.data] : []
    } catch {
      return []
    }
  })
  useGroupStore.setState((state) => {
    // What was made while this loaded is newer.
    const made = new Set(state.groups.map(({ id }) => id))
    const others = groups.filter(({ id }) => !made.has(id))
    return { groups: sortGroups([...others, ...state.groups]) }
  })
}

export function findGroup(id: string | undefined): ChatGroup | undefined {
  return useGroupStore.getState().groups.find((group) => group.id === id)
}

/** Saves groups, then shows them, so the sidebar never has one that isn't. */
async function saveGroups(groups: readonly ChatGroup[]): Promise<void> {
  if (isTauri()) {
    for (const group of groups) {
      const args = { group: { id: group.id, data: JSON.stringify(group) } }
      await callDesktop("save_chat_group", args, z.null())
    }
  }
  const changed = new Map(groups.map((group) => [group.id, group]))
  useGroupStore.setState(({ groups: kept }) => ({
    groups: sortGroups([
      ...kept.map((group) => changed.get(group.id) ?? group),
      ...groups.filter(({ id }) => !kept.some((group) => group.id === id)),
    ]),
  }))
}

/** The chats that can be in a group, of those asked for. */
function joinable(ids: readonly string[]): string[] {
  const { chats, saved } = useChatStore.getState()
  return ids.filter((id) => {
    const chat = chats[id] ?? saved[id]
    return chat && !chat.archivedAt && canJoinGroup(chat)
  })
}

interface NewGroup {
  name: string
  color?: ProjectColor
  /** The chats it starts with. */
  chatIds: readonly string[]
  /** Its id, when a device chose one. */
  id?: string
}

/** Makes a group and puts chats in it. Returns its id. */
export async function createGroup({
  name,
  color,
  chatIds,
  id = crypto.randomUUID(),
}: NewGroup): Promise<string> {
  const named = groupName(name)
  if (!named) throw new Error("Give the group a name.")
  const { groups } = useGroupStore.getState()
  const group = chatGroupSchema.parse({
    id,
    name: named,
    color,
    order: nextOrder(groups),
    createdAt: Date.now(),
  })
  await saveGroups([group])
  changeChats(joinable(chatIds), { groupId: group.id })
  return group.id
}

/** Renames a group or changes its color. */
export async function editGroup(
  id: string,
  change: { name?: string; color?: ProjectColor | null }
): Promise<void> {
  const group = findGroup(id)
  if (!group) throw new Error("This group doesn’t exist anymore.")
  const name = change.name === undefined ? group.name : groupName(change.name)
  if (!name) throw new Error("Give the group a name.")
  const color =
    change.color === undefined ? group.color : (change.color ?? undefined)
  if (name === group.name && color === group.color) return
  await saveGroups([{ ...group, name, color }])
}

/** Moves a group to `index` among the groups. */
export async function moveGroup(id: string, index: number): Promise<void> {
  await saveGroups(reorderGroups(useGroupStore.getState().groups, id, index))
}

/** Puts chats in a group, taking them out of the one they were in. */
export function addToGroup(ids: readonly string[], groupId: string): void {
  if (!findGroup(groupId)) throw new Error("This group doesn’t exist anymore.")
  changeChats(joinable(ids), { groupId })
}

/** Takes chats out of their group. They stay where they are otherwise. */
export function removeFromGroup(ids: readonly string[]): void {
  changeChats(ids, { groupId: undefined })
}

/**
 * Deletes a group. Its chats stay, out of any group: they're taken out first,
 * so nothing saves them in it again.
 */
export async function deleteGroup(id: string): Promise<void> {
  removeFromGroup(groupMembers(id))
  if (isTauri()) await callDesktop("delete_chat_group", { id }, z.null())
  useGroupStore.setState(({ groups }) => ({
    groups: groups.filter((group) => group.id !== id),
  }))
}

/** The chats in a group, archived ones included. */
export function groupMembers(id: string): string[] {
  const { chats, saved } = useChatStore.getState()
  return Object.values({ ...saved, ...chats })
    .filter(({ groupId }) => groupId === id)
    .map((chat) => chat.id)
}
