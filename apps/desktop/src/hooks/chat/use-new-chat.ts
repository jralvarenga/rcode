import { useNavigate } from "@tanstack/react-router"
import { listen } from "@tauri-apps/api/event"
import { useCallback, useEffect } from "react"

import { hasDialog, useCurrentTab } from "@/hooks/chat/use-chat-tabs"
import { focusComposer } from "@/lib/chat/composer-focus"
import { changeDraft, startNewChat } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { openTab } from "@/lib/chat/tabs"
import { isDesktopApp } from "@/lib/platform"
import { matchesShortcut } from "@/lib/shortcuts/store"

/**
 * Opens an empty New chat in a new tab after the current one, like a
 * browser's new tab, and binds its shortcut to it, ⌘T and ⌘N (Ctrl+T, Ctrl+N)
 * by default. On macOS the
 * menu bar's New Tab sends `new-tab`. An empty one that is open already is
 * reused.
 */
export function useOpenNewChat(): (folder?: string) => void {
  const navigate = useNavigate()
  const current = useCurrentTab()
  return useCallback(
    (folder?: string) => {
      startNewChat()
      const id = useChatStore.getState().draftId
      if (folder) changeDraft(id, { folder })
      openTab(id, current)
      void navigate({ to: "/new", search: (search) => search }).then(
        focusComposer
      )
    },
    [navigate, current]
  )
}

export function useNewChat(): () => void {
  const open = useOpenNewChat()
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (!matchesShortcut(event, "tabs.new") || event.repeat) return
      if (event.defaultPrevented || hasDialog()) return
      event.preventDefault()
      open()
    }
    window.addEventListener("keydown", onKeyDown)
    const stopListening = isDesktopApp
      ? listen("new-tab", () => {
          if (!hasDialog()) open()
        })
      : undefined
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      void stopListening?.then((stop) => stop())
    }
  }, [open])

  return useCallback(() => open(), [open])
}
