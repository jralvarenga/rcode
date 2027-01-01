import { FolderTree, List, type LucideIcon } from "lucide-react"

import type { SidebarChats } from "@/lib/chat/preferences"

/** The ways the sidebar lists the chats, for Settings and its own menu. */
export const SIDEBAR_VIEWS: {
  value: SidebarChats
  title: string
  detail: string
  icon: LucideIcon
}[] = [
  {
    value: "projects",
    title: "By project",
    detail: "Each project has its chats under it.",
    icon: FolderTree,
  },
  {
    value: "list",
    title: "All chats",
    detail: "One list, with the latest chats first.",
    icon: List,
  },
]
