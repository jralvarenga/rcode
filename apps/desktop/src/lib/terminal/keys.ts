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
