import { SidebarMenuButton, SidebarMenuItem } from "@repo/ui/components/sidebar"
import { useEffect, useState } from "react"

import { useNavigationHistory } from "@/contexts/navigation-history"
import { chatPath } from "@/lib/routes"
import { formatRelativeTime } from "@/lib/utils"
import type { Chat } from "@/models/chat"

interface Props {
  chat: Chat
}

/**
 * Chat row: truncated title and a muted relative timestamp. Indented so the
 * title lines up with the labels of icon rows above it.
 */
export function ChatRow({ chat }: Props) {
  const { current, push } = useNavigationHistory()
  const [now, setNow] = useState(() => new Date())
  const path = chatPath(chat.id)
  const isActive = current === path

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        aria-current={isActive ? "page" : undefined}
        onClick={() => push(path)}
        className="gap-3 rounded-lg pl-8 text-sidebar-foreground/85 transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none data-active:bg-sidebar-accent data-active:hover:bg-sidebar-accent"
      >
        <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        <time
          dateTime={chat.updatedAt.toISOString()}
          className="shrink-0 font-mono text-xs text-sidebar-foreground/65 tabular-nums"
        >
          {formatRelativeTime(chat.updatedAt, now)}
        </time>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
