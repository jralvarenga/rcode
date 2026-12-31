import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { useSidebar } from "@repo/ui/components/sidebar"
import { PanelLeft, Settings2 } from "lucide-react"
import type { ReactNode } from "react"

import { AppearanceMenuItems } from "@/components/sidebar/appearance-menu"
import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import { useSettings } from "@/hooks/use-settings"
import { usePreferences } from "@/lib/chat/preferences"
import { SIDEBAR_VIEWS } from "@/lib/sidebar-views"

interface Props {
  children: ReactNode
}

/**
 * What a right-click on the sidebar offers, where nothing in it has a menu of
 * its own: how it lists the chats and how rcode looks, as in Settings →
 * Appearance, and hiding it.
 */
export function SidebarViewMenu({ children }: Props) {
  const sidebarChats = usePreferences((state) => state.sidebarChats)
  const setSidebarChats = usePreferences((state) => state.setSidebarChats)
  const { toggleSidebar } = useSidebar()
  const { open: openSettings } = useSettings()
  const hideKeys = useShortcutLabel("sidebar.toggle")
  return (
    <ContextMenu>
      <ContextMenuTrigger className="flex min-h-0 flex-1 flex-col">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: it only lets events by. */}
        <div
          className="contents"
          // Text fields keep the system's menu, with Paste. What opens over the
          // sidebar, like its popovers, only gets here through React.
          onContextMenu={(event) => {
            const { currentTarget, target } = event
            if (
              target instanceof Element &&
              (target.closest("input") || !currentTarget.contains(target))
            ) {
              event.stopPropagation()
            }
          }}
        >
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-56" finalFocus="none">
        <ContextMenuGroup>
          <ContextMenuLabel>Chats in the sidebar</ContextMenuLabel>
          <ContextMenuRadioGroup
            onValueChange={(next) => {
              const view = SIDEBAR_VIEWS.find(({ value }) => value === next)
              if (view) setSidebarChats(view.value)
            }}
            value={sidebarChats}
          >
            {SIDEBAR_VIEWS.map(({ value, title, icon: Icon }) => (
              <ContextMenuRadioItem closeOnSelect key={value} value={value}>
                <Icon className="text-muted-foreground" />
                {title}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <AppearanceMenuItems />
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={toggleSidebar}>
          <PanelLeft />
          Hide sidebar
          {hideKeys && <ContextMenuShortcut>{hideKeys}</ContextMenuShortcut>}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => openSettings("appearance")}>
          <Settings2 />
          Appearance settings
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
