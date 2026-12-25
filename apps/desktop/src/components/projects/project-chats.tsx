import { Button } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"
import { CircleCheck, Undo2 } from "lucide-react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatStatus } from "@/components/sidebar/chat-status"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { isSettled } from "@/lib/chat/list"
import { settleChats, unsettleChat } from "@/lib/chat/organize"
import type { ListedChat } from "@/models/chat"

interface Props {
  chats: readonly ListedChat[]
}

/** The chats of a project, each with a way to settle it or bring it back. */
export function ProjectChats({ chats }: Props) {
  const { linkClick } = useTabActions()
  return (
    <ul className="-mx-3 flex flex-col gap-0.5">
      {chats.map((chat) => {
        const isDone = isSettled(chat)
        const Icon = isDone ? Undo2 : CircleCheck
        const label = isDone ? "Un-settle" : "Settle"
        return (
          <li className="group/chat relative" key={chat.id}>
            <Link
              className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm outline-none group-hover/chat:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={linkClick(chat.id)}
              params={{ chatId: chat.id }}
              to="/chats/$chatId"
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                <ChatActivity chat={chat} />
              </span>
              <span
                className={
                  isDone
                    ? "min-w-0 flex-1 truncate text-muted-foreground"
                    : "min-w-0 flex-1 truncate"
                }
              >
                {chat.title}
              </span>
              <ChatStatus chat={chat} isActive={false} />
              {!chat.isUnsent && !chat.activity && (
                <span
                  aria-hidden="true"
                  className="hidden w-6 shrink-0 group-focus-within/chat:block group-hover/chat:block"
                />
              )}
            </Link>
            {/* Beside the link, since a link can't hold buttons. */}
            {!chat.isUnsent && !chat.activity && (
              <Button
                aria-label={`${label} ${chat.title}`}
                className="absolute top-2 right-2 opacity-0 group-focus-within/chat:opacity-100 group-hover/chat:opacity-100"
                onClick={() =>
                  isDone ? unsettleChat(chat.id) : settleChats([chat.id])
                }
                size="icon-xs"
                title={label}
                variant="ghost"
              >
                <Icon />
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
