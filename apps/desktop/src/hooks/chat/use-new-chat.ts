import { useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect } from "react"

import { startNewChat } from "@/lib/chat/drafts"
import { hasModifier } from "@/lib/platform"

/** Opens an empty New chat, and binds ⌘N (Ctrl+N) to it. */
export function useNewChat(): () => void {
  const navigate = useNavigate()
  const open = useCallback(() => {
    startNewChat()
    void navigate({ to: "/new", search: (search) => search })
  }, [navigate])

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
