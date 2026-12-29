import { activeDocument, chatWindowDocuments } from "@/lib/chat-windows/windows"

/** Past this the person went on to something else. */
const WAIT_MS = 3000

/** The terminal that gets the cursor as soon as it's on the page. */
let wanted: { id: string; since: number } | undefined

function find(id: string): HTMLElement | null {
  const selector = `[data-terminal="${CSS.escape(id)}"] textarea.xterm-helper-textarea`
  // It can be in a chat's own window.
  for (const view of [document, ...chatWindowDocuments()]) {
    const found = view.querySelector<HTMLElement>(selector)
    if (found) return found
  }
  return null
}

/** Puts the cursor in a terminal, now or once it shows. */
export function requestTerminalFocus(id: string): void {
  wanted = { id, since: Date.now() }
  const input = find(id)
  if (!input) return
  wanted = undefined
  input.focus({ preventScroll: true })
}

/** Called by a terminal that just showed up. */
export function takeTerminalFocus(id: string): void {
  if (wanted?.id !== id || Date.now() - wanted.since > WAIT_MS) return
  // It stays wanted, since the page can take it out and put it back at once.
  find(id)?.focus({ preventScroll: true })
}

/** The terminal the cursor is in, if any. */
export function focusedTerminal(): string | undefined {
  return activeDocument().activeElement?.closest<HTMLElement>("[data-terminal]")
    ?.dataset.terminal
}
