import { useMemo } from "react"

import { useChatList } from "@/hooks/chat/use-chat-list"
import type { ListedChat } from "@/models/chat"
import type { ListedProject } from "@/models/project"

export type ActiveChat = {
  chat: ListedChat
  /** The project it works in, when it has one. */
  project?: Pick<ListedProject, "name" | "folders">
}

/**
 * The chats whose agent is working, and those that wait for an answer, the
 * latest first. Archived chats never are either.
 */
export function useActiveChats(): {
  working: ActiveChat[]
  waiting: ActiveChat[]
} {
  const { active } = useChatList()

  return useMemo(() => {
    const all: ActiveChat[] = [
      ...active.projects.flatMap(({ name, folders, recentChats }) =>
        recentChats.map((chat) => ({ chat, project: { name, folders } }))
      ),
      ...active.chats.map((chat) => ({ chat })),
    ].sort((a, b) => b.chat.updatedAt.getTime() - a.chat.updatedAt.getTime())
    return {
      working: all.filter(({ chat }) => chat.activity === "running"),
      waiting: all.filter(({ chat }) => chat.activity === "waiting"),
    }
  }, [active])
}
