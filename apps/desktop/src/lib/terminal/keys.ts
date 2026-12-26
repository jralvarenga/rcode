export type TerminalAction =
  | "splitRight"
  | "splitDown"
  | "new"
  | "close"
  | "previous"
  | "next"
  | "find"
  | "clear"

type Keys = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>

const macKeys: Record<string, TerminalAction> = {
  d: "splitRight",
  "shift+d": "splitDown",
  n: "new",
  w: "close",
  f: "find",
  k: "clear",
  "shift+bracketleft": "previous",
  "shift+bracketright": "next",
}

/** Ctrl with a letter belongs to the shell, so elsewhere they need Shift. */
const otherKeys: Record<string, TerminalAction> = {
  d: "splitRight",
  e: "splitDown",
  n: "new",
  w: "close",
  f: "find",
  k: "clear",
  bracketleft: "previous",
  bracketright: "next",
}

function keyName({ key, code }: Keys): string {
  // Shift turns [ into {, and layouts move it, so brackets go by place.
  return code.startsWith("Bracket") ? code.toLowerCase() : key.toLowerCase()
}

/** Whether the keys show or hide the terminal, wherever the focus is. */
export function isToggle(event: Keys, isMac: boolean): boolean {
  const { key, metaKey, ctrlKey, altKey, shiftKey } = event
  const [held, other] = isMac ? [metaKey, ctrlKey] : [ctrlKey, metaKey]
  return held && !other && !altKey && !shiftKey && key.toLowerCase() === "j"
}

/** What keys pressed in a terminal do in rcode, if they aren't the shell's. */
export function terminalAction(
  event: Keys,
  isMac: boolean
): TerminalAction | undefined {
  const { metaKey, ctrlKey, altKey, shiftKey } = event
  const name = keyName(event)
  if (altKey) return undefined
  if (isMac) {
    if (!metaKey || ctrlKey) return undefined
    return macKeys[shiftKey ? `shift+${name}` : name]
  }
  return ctrlKey && shiftKey && !metaKey ? otherKeys[name] : undefined
}

/**
 * What macOS's editing keys type in a shell: ⌘← and ⌘→ go to the ends of the
 * line, ⌥← and ⌥→ move by word, ⌘⌫ deletes to the start, and ⌥⌫ a word.
 * From T3 Code. Full-screen programs get the arrows as they are.
 */
export function editingKeys(
  { key, metaKey, ctrlKey, altKey, shiftKey }: Keys,
  isMac: boolean,
  isFullScreen: boolean
): string | undefined {
  if (shiftKey || ctrlKey) return undefined
  if (isMac && metaKey && !altKey) {
    if (key === "Backspace") return "\x15"
    if (isFullScreen) return undefined
    if (key === "ArrowLeft") return "\x01"
    if (key === "ArrowRight") return "\x05"
  }
  if (altKey && !metaKey) {
    if (key === "Backspace") return "\x1b\x7f"
    if (isFullScreen) return undefined
    if (key === "ArrowLeft") return "\x1bb"
    if (key === "ArrowRight") return "\x1bf"
  }
  return undefined
}
