import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Globe, PanelRight } from "lucide-react"

import { BrowserView } from "@/components/browser/browser-view"
import { FromChat } from "@/components/preview/from-chat"
import { usePreviewPlace } from "@/hooks/browser/use-preview-place"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { openPlayer } from "@/lib/browser/player-store"
import { useBrowserStore } from "@/lib/browser/store"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"

/** One page of the built-in browser over the whole view, with its chat. */
export function BrowserPage({ tabId }: { tabId: string }) {
  const tab = useBrowserStore(({ tabs }) => tabs.find(({ id }) => id === tabId))
  const { goTo } = useTabActions()
  const { showBesideChat } = usePreviewPlace()
  if (!tab) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Globe />
          </EmptyMedia>
          <EmptyTitle>This page is closed</EmptyTitle>
          <EmptyDescription>
            Open another one from its chat’s browser.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  const { chatId } = tab
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-2">
        <FromChat chatId={chatId} />
        <Button
          className="ml-auto shrink-0 text-muted-foreground"
          onClick={() => showBesideChat(chatId, { kind: "browser", tabId })}
          size="xs"
          variant="ghost"
        >
          <PanelRight /> Show beside the chat
        </Button>
      </div>
      <BrowserView
        onFloat={() => {
          useWorkspacePanel.getState().select(chatId, "closed")
          openPlayer(chatId, { kind: "browser", tabId })
          void goTo(chatId)
        }}
        tab={tab}
      />
    </div>
  )
}
