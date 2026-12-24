/** The event that asks the open chat's composer for the focus. */
const FOCUS_COMPOSER = "rcode:focus-composer"

/** Asks the open chat's composer for the focus, like a new browser tab's address bar. */
export function focusComposer(): void {
  window.dispatchEvent(new Event(FOCUS_COMPOSER))
}

/** Calls `focus` whenever the composer is asked for the focus. */
export function onFocusComposer(focus: () => void): () => void {
  window.addEventListener(FOCUS_COMPOSER, focus)
  return () => window.removeEventListener(FOCUS_COMPOSER, focus)
}
