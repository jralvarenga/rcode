import { useEffect, useRef } from "react"

import { type Binding, bindingOf } from "@/lib/shortcuts/keys"
import { setRecording } from "@/lib/shortcuts/store"

interface Options {
  /** Whether keys are being recorded now. */
  isRecording: boolean
  allowModifierPair?: boolean
  /**
   * Gets the keys pressed, once a key other than a modifier is, and the
   * place of that key on the keyboard (`event.code`).
   */
  onKeys: (binding: Binding, code: string) => void
  /** Escape on its own stops without keys. */
  onCancel: () => void
}

/**
 * Records the next keys pressed, before anything else in the window sees
 * them: no shortcut runs meanwhile, and the menu bar doesn't get them either.
 */
export function useKeyRecorder({
  isRecording,
  allowModifierPair = false,
  onKeys,
  onCancel,
}: Options): void {
  const latest = useRef({ onKeys, onCancel })
  latest.current = { onKeys, onCancel }

  useEffect(() => {
    if (!isRecording) return
    setRecording(true)
    const held = new Set<string>()
    function onKeyDown(event: KeyboardEvent): void {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat || event.isComposing) return
      const modifier = /^(Shift|Control|Alt|Meta)(Left|Right)$/.exec(
        event.code
      )?.[1]
      if (allowModifierPair && modifier) {
        held.add(event.code)
        if (
          held.size === 2 &&
          held.has(`${modifier}Left`) &&
          held.has(`${modifier}Right`)
        ) {
          const pair = {
            Shift: "shift",
            Control: "control",
            Alt: "option",
            Meta: "command",
          }
          latest.current.onKeys(
            `pair-${pair[modifier as keyof typeof pair]}`,
            event.code
          )
        }
        return
      }
      const binding = bindingOf(event)
      if (binding === "escape") latest.current.onCancel()
      else if (binding !== undefined) latest.current.onKeys(binding, event.code)
    }
    const onKeyUp = (event: KeyboardEvent) => held.delete(event.code)
    const onBlur = () => held.clear()
    window.addEventListener("keydown", onKeyDown, { capture: true })
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", onBlur)
    return () => {
      setRecording(false)
      window.removeEventListener("keydown", onKeyDown, { capture: true })
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", onBlur)
    }
  }, [isRecording, allowModifierPair])
}
