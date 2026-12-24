import { useNavigate } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { useCallback, useEffect } from "react"

import { hasDialog, useCurrentTab } from "@/hooks/chat/use-chat-tabs"
import { focusComposer } from "@/lib/chat/composer-focus"
import { startNewChat } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { openTab } from "@/lib/chat/tabs"
import { hasModifier } from "@/lib/platform"

/**
 * Opens an empty New chat in a new tab after the current one, like a
 * browser's new tab, and binds ⌘T and ⌘N (Ctrl+T, Ctrl+N) to it. On macOS the
 * menu bar's New Tab sends `new-tab`. An empty one that is open already is
 * reused.
 */
export function useNewChat(): () => void {
  const navigate = useNavigate()
  const current = useCurrentTab()
  const open = useCallback(() => {
    startNewChat()
    openTab(useChatStore.getState().draftId, current)
    void navigate({ to: "/new", search: (search) => search }).then(
      focusComposer
    )
  }, [navigate, current])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      const key = event.key.toLowerCase()
      if ((key !== "n" && key !== "t") || !hasModifier(event)) return
      if (event.shiftKey || event.altKey || event.repeat) return
      if (event.defaultPrevented || hasDialog()) return
      event.preventDefault()
      open()
    }
    window.addEventListener("keydown", onKeyDown)
    const stopListening = isTauri()
      ? listen("new-tab", () => {
          if (!hasDialog()) open()
        })
      : undefined
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      void stopListening?.then((stop) => stop())
    }
  }, [open])

  return open
}
