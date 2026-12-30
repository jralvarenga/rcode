import { useSidebar } from "@repo/ui/components/sidebar"
import { useMatchRoute, useNavigate, useParams } from "@tanstack/react-router"
import {
  AppWindow,
  Cable,
  ChartNoAxesColumn,
  FolderPlus,
  MessageCirclePlus,
  PanelLeft,
  ScanLine,
  Settings2,
  SunMoon,
  Users,
} from "lucide-react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useOpenNewChat } from "@/hooks/chat/use-new-chat"
import { useUsageDialog } from "@/hooks/usage/use-usage-dialog"
import { useSettings } from "@/hooks/use-settings"
import { resolveMode } from "@/lib/appearance/apply"
import { useChatStore } from "@/lib/chat/store"
import { popOutChat } from "@/lib/chat-windows/store"
import { chatWindowsSupported } from "@/lib/chat-windows/windows"
import { openShareDialog } from "@/lib/guests/dialog"
import { useHost } from "@/lib/host/host"
import type { PaletteAction } from "@/lib/palette/items"
import { usePalette } from "@/lib/palette/store"
import { isMacTauri } from "@/lib/platform"
import { openProjectDialog } from "@/lib/projects/dialog"
import { searchSettings } from "@/lib/settings/sections"
import { footerEntries, navEntries } from "@/lib/sidebar-nav"
import { saveTheme } from "@/lib/theme"
import {
  chooseCaptureWindow,
  useCanCapture,
} from "@/lib/window-capture/capture"
import type { ListedProject } from "@/models/project"

/** Everything the palette can do, the most used first. */
export function usePaletteActions(
  projects: readonly ListedProject[]
): PaletteAction[] {
  const navigate = useNavigate()
  const { goTo } = useTabActions()
  const openNewChat = useOpenNewChat()
  const settings = useSettings()
  const usage = useUsageDialog()
  const { toggleSidebar } = useSidebar()
  const { chatId } = useParams({ strict: false })
  const canPopOut = useChatStore(
    ({ chats }) => chatWindowsSupported && Boolean(chatId && chats[chatId])
  )
  const shared = useSharedChat()
  const canCapture = useCanCapture()
  const computer = useHost((state) => state.computer)

  return [
    {
      id: "new-chat",
      title: "New chat",
      icon: MessageCirclePlus,
      keywords: "start ask agent thread session",
      shortcut: "tabs.new",
      isSuggested: true,
      run: () => openNewChat(),
    },
    {
      id: "new-project",
      title: "New project",
      icon: FolderPlus,
      keywords: "add create folder clone repository",
      isSuggested: true,
      run: () => openProjectDialog(),
    },
    {
      id: "settings",
      title: "Settings",
      icon: Settings2,
      keywords: "preferences options",
      shortcut: "settings.open",
      isSuggested: true,
      run: () => settings.open(),
    },
    ...[...navEntries, ...footerEntries].map(({ route, icon, tab }) => ({
      id: `page:${route.path}`,
      title: route.title,
      place: "Go to",
      icon,
      keywords: "open page",
      run: () => void (tab ? goTo(tab) : navigate({ to: route.path })),
    })),
    {
      id: "usage",
      title: "Usage",
      icon: ChartNoAxesColumn,
      keywords: "tokens cost limits plan",
      run: usage.open,
    },
    ...(shared
      ? [
          {
            id: "share-guest",
            title: "Share chat with guest",
            icon: Users,
            keywords: "invite link teammate browser stop sharing",
            run: () => openShareDialog(shared),
          },
        ]
      : []),
    {
      id: "theme",
      title: "Switch between light and dark",
      icon: SunMoon,
      keywords: "theme mode appearance",
      shortcut: "appearance.toggleMode",
      run: () => saveTheme(resolveMode() === "dark" ? "light" : "dark"),
    },
    {
      id: "outside",
      title: "Use rcode in another app",
      icon: Cable,
      keywords: "mcp claude code codex chatgpt connect outside oauth",
      run: () => settings.open("outside"),
    },
    {
      id: "sidebar",
      title: "Show or hide the sidebar",
      icon: PanelLeft,
      keywords: "toggle panel",
      shortcut: "sidebar.toggle",
      run: toggleSidebar,
    },
    ...(canPopOut && chatId
      ? [
          {
            id: "chat-window",
            title: "Open chat in new window",
            icon: AppWindow,
            keywords: "pop out separate window screen move",
            run: () => popOutChat(chatId),
          },
        ]
      : []),
    ...projects.flatMap(({ id, name, folders }) => {
      const [folder] = folders
      if (!folder) return []
      return {
        id: `new-chat:${id}`,
        title: `New chat in ${name}`,
        icon: MessageCirclePlus,
        keywords: "start ask agent",
        run: () => openNewChat(folder),
      }
    }),
    ...(canCapture
      ? [
          {
            id: "capture-window",
            title: "Capture a window",
            icon: ScanLine,
            keywords: "snapshot screenshot picture attach",
            // From a chat window, the picture goes to that chat.
            run: () => void chooseCaptureWindow(usePalette.getState().fromChat),
          },
        ]
      : []),
    ...searchSettings("", isMacTauri && !computer).flatMap(({ sections }) =>
      sections.map(({ id, title, icon, keywords }) => ({
        id: `settings:${id}`,
        title,
        place: "Settings",
        icon,
        keywords,
        run: () => settings.open(id),
      }))
    ),
  ]
}

/** The chat on screen that can be shared, when there is one. */
function useSharedChat(): { id: string; title: string } | undefined {
  const matchRoute = useMatchRoute()
  const match = matchRoute({ to: "/chats/$chatId" })
  const chatId = match ? match.chatId : undefined
  return useChatStore((state) => {
    if (!chatId) return undefined
    const chat = state.chats[chatId] ?? state.saved[chatId]
    if (!chat || chat.archivedAt || chat.sideOf || chat.delegation) {
      return undefined
    }
    return chat
  })
}
