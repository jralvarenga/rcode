import { Skeleton } from "@repo/ui/components/skeleton"
import { useMemo } from "react"

import { ArchivedChat } from "@/components/settings/archived/archived-chat"
import { listArchived } from "@/lib/chat/list"
import { useChatStore } from "@/lib/chat/store"

/** Every archived chat, the last one archived first. */
export function ArchivedPage() {
  const chats = useChatStore((state) => state.chats)
  const saved = useChatStore((state) => state.saved)
  const isListed = useChatStore((state) => state.isListed)
  const archived = useMemo(
    () => listArchived({ ...saved, ...chats }),
    [saved, chats]
  )

  if (!isListed) return <Skeleton className="h-16 rounded-xl" />
  if (!archived.length) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        No archived chats. Right-click a chat in the sidebar to archive it.
      </p>
    )
  }
  return (
    <ul className="divide-y">
      {archived.map((chat) => (
        <ArchivedChat chat={chat} key={chat.id} />
      ))}
    </ul>
  )
}
