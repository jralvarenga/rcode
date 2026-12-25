import { Link } from "@tanstack/react-router"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { isSettled } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"

const MAX_CHATS = 5

interface Props {
  /** The chats that work in the worktree, settled ones too. */
  chats: readonly ListedChat[]
  /** What the worktree is on. A chat last on another branch says so. */
  branch: string | null
}

/** The open chats of a worktree. The rest are only counted. */
export function WorktreeChats({ chats, branch }: Props) {
  const { linkClick } = useTabActions()
  const open = chats.filter((chat) => !isSettled(chat))
  const shown = open.slice(0, MAX_CHATS)
  const settled = chats.length - open.length
  const others = [
    ...(open.length > shown.length
      ? [`${open.length - shown.length} more`]
      : []),
    ...(settled ? [`${settled} settled`] : []),
  ].join(", ")
  if (!chats.length) {
    return <p className="px-2 text-sm text-muted-foreground">No chats yet.</p>
  }
  return (
    <>
      <ul className="flex min-w-0 flex-col">
        {shown.map((chat) => (
          <li key={chat.id}>
            <Link
              className="flex h-9 min-w-0 items-center gap-2.5 rounded-lg px-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={linkClick(chat.id)}
              params={{ chatId: chat.id }}
              to="/chats/$chatId"
            >
              <ChatActivity chat={chat} />
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
              {chat.branch && chat.branch !== branch && (
                <span className="max-w-[40%] truncate font-mono text-xs text-muted-foreground">
                  {chat.branch}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {others && (
        <p className="px-2 text-xs text-muted-foreground">
          {shown.length > 0 ? `and ${others}` : others}
        </p>
      )}
    </>
  )
}
