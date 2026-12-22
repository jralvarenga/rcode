import { SidebarMenuButton, SidebarMenuItem } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { Link, useMatchRoute } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { formatRelativeTime } from "@/lib/utils"
import type { Chat } from "@/models/chat"

interface Props {
  chat: Chat
}

/**
 * Chat row: truncated title and a muted relative timestamp, or a dot while
 * its agent works or waits for an answer. Indented so the title lines up with
 * the labels of icon rows above it.
 */
export function ChatRow({ chat }: Props) {
  const link = { to: "/chats/$chatId", params: { chatId: chat.id } } as const
  const isActive = Boolean(useMatchRoute()(link))
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        render={<Link {...link} draggable={false} />}
        className="gap-3 rounded-lg pl-8 text-sidebar-foreground/85 transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none data-active:bg-sidebar-accent data-active:hover:bg-sidebar-accent"
      >
        <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        {chat.activity ? (
          <span
            aria-label={chat.activity === "waiting" ? "Needs you" : "Working"}
            className={cn(
              "size-1.5 shrink-0 animate-pulse rounded-full motion-reduce:animate-none",
              chat.activity === "waiting" ? "bg-warning" : "bg-usage"
            )}
            role="img"
          />
        ) : (
          <time
            dateTime={chat.updatedAt.toISOString()}
            className="shrink-0 font-mono text-xs text-sidebar-foreground/65 tabular-nums"
          >
            {formatRelativeTime(chat.updatedAt, now)}
          </time>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
