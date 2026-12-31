import { CornerDownRight } from "lucide-react"
import type { ReactNode } from "react"

import { SideChatMenu } from "@/components/side-chats/side-chat-menu"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"

interface RowProps {
  chatId: string
  /** How it came from that chat, such as "Side chat of". */
  label: string
  /** The chat's name when it isn't here anymore. */
  title?: string
  /** What can be done with the page, at the end of the row. */
  children?: ReactNode
}

/**
 * Says which chat this one came from, always in view above it, and opens that
 * chat with a click.
 */
export function OriginRow({ chatId, label, title, children }: RowProps) {
  const { goTo, linkClick } = useTabActions()
  const source = useChatStore(
    ({ chats, saved }) => chats[chatId] ?? saved[chatId]
  )
  const name = source?.title ?? title
  if (!name) return null
  return (
    <div className="mx-auto flex min-h-10 w-full max-w-[688px] shrink-0 items-center gap-1 px-6 pt-2">
      <p className="flex h-7 min-w-0 flex-1 items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <CornerDownRight aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="shrink-0">{label}</span>
        {source ? (
          <button
            className="min-w-0 cursor-default truncate rounded-sm font-medium text-foreground underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={(event) => {
              linkClick(chatId)(event)
              if (!event.defaultPrevented) void goTo(chatId)
            }}
            title={`Open ${name}`}
            type="button"
          >
            {name}
          </button>
        ) : (
          <span className="truncate">{name}</span>
        )}
      </p>
      {children}
    </div>
  )
}

/** The chat this one came from: as a task, a side chat or a branch. */
export function ChatOrigin({ chatId }: { chatId: string }) {
  // It reads the chat itself, since the page doesn't render for every reply.
  const chat = useChatStore(({ chats }) => chats[chatId])
  if (!chat) return null
  const { delegation, sideOf, branchedFrom } = chat
  if (delegation) {
    return <OriginRow chatId={delegation.parentId} label="Task from" />
  }
  if (sideOf) {
    return (
      <OriginRow chatId={sideOf.chatId} label="Side chat of">
        {chat.turns.length > 0 && <SideChatMenu chat={chat} />}
      </OriginRow>
    )
  }
  if (branchedFrom) {
    return (
      <OriginRow
        chatId={branchedFrom.chatId}
        label="Branched from"
        title={branchedFrom.title}
      />
    )
  }
  return null
}
