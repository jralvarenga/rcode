import { useMatchRoute } from "@tanstack/react-router"
import { useMemo, useRef } from "react"

import { groupChats, listDrafts, listOpenChat } from "@/lib/chat/list"
import { useChatStore } from "@/lib/chat/store"
import { useProjectStore } from "@/lib/projects/store"
import type { ChatView, Conversation, ListedChat } from "@/models/chat"
import type { ListedProject } from "@/models/project"

type ChatList = {
  projects: ListedProject[]
  chats: ListedChat[]
  /** Those put away as done, with a project or not. */
  settled: ListedChat[]
  /** Those put away until a time, the first to come back first. */
  snoozed: ListedChat[]
  /** The ones agents handed to other agents. */
  tasks: ListedChat[]
}

/**
 * Lists every chat for the sidebar, opened or not, along with the drafts. The
 * one being written in New chat isn't listed until it's left.
 */
export function useChatList(): Record<ChatView, ChatList> {
  const matchRoute = useMatchRoute()
  // Home writes the next new chat too, until it hands it to New chat.
  const isNewChat = Boolean(
    matchRoute({ to: "/new" }) || matchRoute({ to: "/" })
  )
  const opened = matchRoute({ to: "/chats/$chatId" })
  const openId = opened ? opened.chatId : undefined
  const heldAt = useRef(new Map<string, number>())
  const saved = useChatStore((state) => state.saved)
  const projects = useProjectStore((state) => state.projects)
  const pickOpen = useSameRows(({ chats }) =>
    Object.values<Conversation>(chats).map(listOpenChat)
  )
  const pickDrafts = useSameRows(({ drafts, draftId, chats, saved }) =>
    listDrafts(drafts, {
      isSent: (id) => id in chats || id in saved,
      hiddenId: isNewChat ? draftId : undefined,
      openId,
      heldAt: heldAt.current,
    })
  )
  const open = useChatStore(pickOpen)
  const drafts = useChatStore(pickDrafts)

  return useMemo(() => {
    const opened = new Set(open.map(({ id }) => id))
    const others = Object.values(saved).filter(({ id }) => !opened.has(id))
    const chats = [...open, ...others]
    return {
      active: groupChats(chats, drafts, projects),
      archived: groupChats(chats, drafts, projects, "archived"),
    }
  }, [saved, open, drafts, projects])
}

type State = ReturnType<typeof useChatStore.getState>

/**
 * Keeps the rows from before while they say the same. Only what they show
 * changes the list, not every word an agent writes.
 */
export function useSameRows<Row>(
  pick: (state: State) => Row[]
): (state: State) => Row[] {
  const last = useRef<{ key: string; rows: Row[] }>({
    key: "[]",
    rows: [],
  })
  return (state) => {
    const rows = pick(state)
    const key = JSON.stringify(rows)
    if (key !== last.current.key) last.current = { key, rows }
    return last.current.rows
  }
}
