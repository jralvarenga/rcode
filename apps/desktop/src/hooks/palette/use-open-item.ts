import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { findMessage } from "@/lib/chat/found-message"
import { projectTab } from "@/lib/chat/tabs"
import type { PaletteItem } from "@/lib/palette/items"
import { closePalette } from "@/lib/palette/store"
import { hasModifier } from "@/lib/platform"

/**
 * Closes the palette and goes to what was chosen, in the preview tab like a
 * plain click in the sidebar, or in a tab to keep with ⌘ (Ctrl).
 */
export function useOpenItem(): (item: PaletteItem, event: Event) => void {
  const { goTo, openInTab } = useTabActions()

  return (item, event) => {
    closePalette()
    if (item.kind === "actions") {
      item.action.run()
      return
    }
    // A chat opened for something else must not jump to an earlier find.
    findMessage(
      item.kind === "messages"
        ? {
            chatId: item.chat.id,
            turnId: item.match.turnId,
            source: item.match.source,
          }
        : undefined
    )
    const tab = tabOf(item)
    if (isHeld(event)) openInTab(tab)
    else void goTo(tab)
  }
}

/** Whether ⌘ (Ctrl) was held with the click or the key. */
function isHeld(event: Event): boolean {
  const hasKeys = event instanceof MouseEvent || event instanceof KeyboardEvent
  return hasKeys && hasModifier(event)
}

function tabOf(item: Exclude<PaletteItem, { kind: "actions" }>): string {
  switch (item.kind) {
    case "projects":
      return projectTab(item.project.id)
    case "pullRequests":
      return item.pullRequest.url
    case "issues":
      return item.issue.url
    default:
      return item.chat.id
  }
}
