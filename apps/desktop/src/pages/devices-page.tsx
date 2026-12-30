import { DevicesView } from "@/components/devices/devices-view"
import { usePreviewPlace } from "@/hooks/browser/use-preview-place"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { openPlayer } from "@/lib/browser/player-store"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
import { useDeviceSelection } from "@/lib/devices/selection"

export function DevicesPage() {
  const chatId = useDeviceSelection((state) => state.chatId)
  const { goTo } = useTabActions()
  const { showBesideChat } = usePreviewPlace()
  return (
    <DevicesView
      fromChatId={chatId}
      onFloat={
        chatId === undefined
          ? undefined
          : (device) => {
              useWorkspacePanel.getState().select(chatId, "closed")
              openPlayer(chatId, { kind: "device", ...device })
              void goTo(chatId)
            }
      }
      onMoveToPanel={
        chatId === undefined
          ? undefined
          : () => showBesideChat(chatId, { kind: "devices" })
      }
    />
  )
}
