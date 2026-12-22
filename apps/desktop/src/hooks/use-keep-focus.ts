import { type RefObject, useEffect, useRef } from "react"

/**
 * Focuses `ref` when `step` changes and the keyboard focus was lost with the
 * control that caused it. It then falls back to the page or the dialog, both
 * of which hold the element.
 */
export function useKeepFocus(
  ref: RefObject<HTMLElement | null>,
  step: string
): void {
  const lastStep = useRef(step)

  useEffect(() => {
    if (lastStep.current === step) return
    lastStep.current = step
    const element = ref.current
    const focused = document.activeElement
    if (element && focused !== element && focused?.contains(element)) {
      element.focus({ preventScroll: true })
    }
  }, [ref, step])
}
