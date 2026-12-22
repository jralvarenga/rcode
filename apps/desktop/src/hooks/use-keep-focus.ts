import { type RefObject, useEffect, useRef } from "react"

/**
 * Focuses `ref` when `step` changes and took the focused control with it. The
 * focus then falls back to the page or the dialog, both of which hold the
 * element. A person who clicked away first isn't brought back.
 */
export function useKeepFocus(
  ref: RefObject<HTMLElement | null>,
  step: string
): void {
  const lastStep = useRef(step)
  const lastFocused = useRef<HTMLElement>(null)

  useEffect(() => {
    /** Remembers the control in use, until the focus goes elsewhere. */
    function onFocusIn({ target }: FocusEvent): void {
      const isInside =
        target instanceof HTMLElement && ref.current?.contains(target)
      // The dialog takes the focus when a control disappears.
      if (isInside) lastFocused.current = target
      else if (lastFocused.current?.isConnected) lastFocused.current = null
    }
    document.addEventListener("focusin", onFocusIn)
    return () => document.removeEventListener("focusin", onFocusIn)
  }, [ref])

  useEffect(() => {
    if (lastStep.current === step) return
    lastStep.current = step
    const element = ref.current
    const control = lastFocused.current
    const wasLost =
      control && (!control.isConnected || control.matches(":disabled"))
    if (wasLost && document.activeElement?.contains(element)) {
      element?.focus({ preventScroll: true })
    }
  }, [ref, step])
}
