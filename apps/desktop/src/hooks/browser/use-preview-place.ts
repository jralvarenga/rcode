import { useMemo } from "react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { closePlayer } from "@/lib/browser/player-store"
import { selectTab } from "@/lib/browser/store"
import { usePreferences } from "@/lib/chat/preferences"
import { browserTab, closeTabs, DEVICES_TAB } from "@/lib/chat/tabs"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
import { useDeviceSelection } from "@/lib/devices/selection"

/** What moves between a chat's panel and a tab of its own. */
export type Placed = { kind: "browser"; tabId: string } | { kind: "devices" }

const tabOf = (placed: Placed) =>
  placed.kind === "browser" ? browserTab(placed.tabId) : DEVICES_TAB

/**
 * Shows a page or the devices in a tab or beside their chat. The last choice
 * for each is where every other chat opens them.
 */
export function usePreviewPlace() {
  const { goTo, keep } = useTabActions()
  return useMemo(
    () => ({
      showInTab(chatId: string, placed: Placed): void {
        if (placed.kind === "browser") {
          usePreferences.setState({ browserIn: "tab" })
          selectTab({ id: placed.tabId, chatId })
        } else {
          usePreferences.setState({ devicesIn: "tab" })
          useDeviceSelection.getState().comeFrom(chatId)
        }
        useWorkspacePanel.getState().select(chatId, "closed")
        const tab = tabOf(placed)
        keep(tab)
        void goTo(tab)
      },
      showBesideChat(chatId: string, placed: Placed): void {
        if (placed.kind === "browser") {
          usePreferences.setState({ browserIn: "panel" })
          selectTab({ id: placed.tabId, chatId })
        } else {
          usePreferences.setState({ devicesIn: "panel" })
        }
        closePlayer(chatId)
        useWorkspacePanel.getState().select(chatId, placed.kind)
        // After the chat shows, or the tab beside it would take over.
        void goTo(chatId).then(() => closeTabs([tabOf(placed)]))
      },
    }),
    [goTo, keep]
  )
}
