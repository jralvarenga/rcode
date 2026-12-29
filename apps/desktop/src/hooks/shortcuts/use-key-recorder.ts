import { useEffect, useRef } from "react"

import { type Binding, bindingOf } from "@/lib/shortcuts/keys"
import { setRecording } from "@/lib/shortcuts/store"

interface Options {
  /** Whether keys are being recorded now. */
  isRecording: boolean
  /** Gets the keys pressed, once a key other than a modifier is. */
  onKeys: (binding: Binding) => void
  /** Escape on its own stops without keys. */
  onCancel: () => void
}

/**
 * Records the next keys pressed, before anything else in the window sees
 * them: no shortcut runs meanwhile, and the menu bar doesn't get them either.
 */
export function useKeyRecorder({
  isRecording,
  onKeys,
  onCancel,
}: Options): void {
  const latest = useRef({ onKeys, onCancel })
  latest.current = { onKeys, onCancel }

  useEffect(() => {
    if (!isRecording) return
    setRecording(true)
    function onKeyDown(event: KeyboardEvent): void {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat || event.isComposing) return
      const binding = bindingOf(event)
      if (binding === "escape") latest.current.onCancel()
      else if (binding !== undefined) latest.current.onKeys(binding)
    }
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () => {
      setRecording(false)
      window.removeEventListener("keydown", onKeyDown, { capture: true })
    }
  }, [isRecording])
}
