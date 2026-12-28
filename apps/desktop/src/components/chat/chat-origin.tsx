import { CornerDownRight } from "lucide-react"
import type { ReactNode } from "react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import type { Conversation } from "@/models/chat"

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
    <div className="mx-auto flex w-full max-w-[688px] shrink-0 items-center gap-1 px-6 pt-2">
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

/** The chat that handed this one its task, or that it was branched off from. */
export function ChatOrigin({ chat }: { chat: Conversation }) {
  const { delegation, branchedFrom } = chat
  if (delegation) {
    return <OriginRow chatId={delegation.parentId} label="Task from" />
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
