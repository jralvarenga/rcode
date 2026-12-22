import { useMemo } from "react"
import { useShallow } from "zustand/react/shallow"

import { useChatStore } from "@/lib/chat/store"
import { folderName } from "@/lib/chat/workspaces"
import type { Chat } from "@/models/chat"
import type { Project } from "@/models/project"

/**
 * Lists the chats for the sidebar, the latest first: those of each project
 * under it, and the rest on their own.
 */
export function useChatList(): { projects: Project[]; chats: Chat[] } {
  // Only these change the list, not every word an agent writes.
  const rows = useChatStore(
    useShallow(({ chats }) =>
      Object.values(chats).map((chat) =>
        JSON.stringify([
          chat.id,
          chat.title,
          chat.updatedAt.getTime(),
          chat.folder ?? "",
          chat.turns.at(-1)?.status === "running",
          chat.requests.length > 0,
        ])
      )
    )
  )

  return useMemo(() => {
    const projects = new Map<string, Project>()
    const alone: Chat[] = []
    const parsed = rows
      .map(
        (row) =>
          JSON.parse(row) as [string, string, number, string, boolean, boolean]
      )
      .sort((a, b) => b[2] - a[2])
    for (const [id, title, updatedAt, folder, isRunning, isWaiting] of parsed) {
      const chat: Chat = {
        id,
        title,
        updatedAt: new Date(updatedAt),
        activity: isWaiting ? "waiting" : isRunning ? "running" : undefined,
      }
      if (!folder) {
        alone.push(chat)
        continue
      }
      const project = projects.get(folder)
      if (project) project.recentChats.push(chat)
      else {
        projects.set(folder, {
          id: folder,
          name: folderName(folder),
          recentChats: [chat],
        })
      }
    }
    return { projects: [...projects.values()], chats: alone }
  }, [rows])
}
