import { useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect } from "react"

import { useCurrentTab } from "@/hooks/chat/use-chat-tabs"
import { startNewChat } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { openTab } from "@/lib/chat/tabs"
import { hasModifier } from "@/lib/platform"

/**
 * Opens an empty New chat in a new tab after the current one, like a
 * browser's new tab, and binds ⌘N (Ctrl+N) to it. An empty one that is open
 * already is reused.
 */
export function useNewChat(): () => void {
  const navigate = useNavigate()
  const current = useCurrentTab()
  const open = useCallback(() => {
    startNewChat()
    openTab(useChatStore.getState().draftId, current)
    void navigate({ to: "/new", search: (search) => search })
  }, [navigate, current])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key.toLowerCase() !== "n" || !hasModifier(event)) return
      if (event.shiftKey || event.altKey || event.repeat) return
      event.preventDefault()
      open()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open])

  return open
}
