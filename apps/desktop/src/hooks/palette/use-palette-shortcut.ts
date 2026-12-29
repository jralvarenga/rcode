import { useEffect } from "react"

import { hasDialog } from "@/hooks/chat/use-chat-tabs"
import { closePalette, openPalette, usePalette } from "@/lib/palette/store"
import { matchesShortcut } from "@/lib/shortcuts/store"

/** Opens and closes the palette with its shortcut, ⌘K by default. */
export function usePaletteShortcut(): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat) return
      if (!matchesShortcut(event, "palette.open")) return
      event.preventDefault()
      if (usePalette.getState().isOpen) closePalette()
      else if (!hasDialog()) openPalette()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])
}
