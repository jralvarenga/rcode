/** One key as the DevTools protocol wants it. */
export type Key = {
  key: string
  code: string
  windowsVirtualKeyCode: number
  /** What it types, if anything. */
  text?: string
}

export type Modifier = "Alt" | "Control" | "Meta" | "Shift"

const NAMED: Record<string, [code: string, virtual: number, text?: string]> = {
  Backspace: ["Backspace", 8],
  Tab: ["Tab", 9],
  Enter: ["Enter", 13, "\r"],
  Escape: ["Escape", 27],
  " ": ["Space", 32, " "],
  PageUp: ["PageUp", 33],
  PageDown: ["PageDown", 34],
  End: ["End", 35],
  Home: ["Home", 36],
  ArrowLeft: ["ArrowLeft", 37],
  ArrowUp: ["ArrowUp", 38],
  ArrowRight: ["ArrowRight", 39],
  ArrowDown: ["ArrowDown", 40],
  Insert: ["Insert", 45],
  Delete: ["Delete", 46],
  Alt: ["AltLeft", 18],
  Control: ["ControlLeft", 17],
  Meta: ["MetaLeft", 91],
  Shift: ["ShiftLeft", 16],
}

const ALIASES: Record<string, string> = {
  space: " ",
  esc: "Escape",
  return: "Enter",
  del: "Delete",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  ctrl: "Control",
  cmd: "Meta",
  command: "Meta",
  option: "Alt",
}

const PUNCTUATION: Record<string, [code: string, virtual: number]> = {
  ";": ["Semicolon", 186],
  "=": ["Equal", 187],
  ",": ["Comma", 188],
  "-": ["Minus", 189],
  ".": ["Period", 190],
  "/": ["Slash", 191],
  "`": ["Backquote", 192],
  "[": ["BracketLeft", 219],
  "\\": ["Backslash", 220],
  "]": ["BracketRight", 221],
  "'": ["Quote", 222],
}

/** Reads a key by its name, like `Enter`, `a` or `F5`. */
export function readKey(name: string): Key | undefined {
  const alias = ALIASES[name.toLowerCase()] ?? name
  const named =
    NAMED[alias] ??
    NAMED[
      Object.keys(NAMED).find(
        (one) => one.toLowerCase() === alias.toLowerCase()
      ) ?? ""
    ]
  if (named) {
    const [code, windowsVirtualKeyCode, text] = named
    const key = Object.keys(NAMED).find((one) => NAMED[one] === named) ?? alias
    return { key, code, windowsVirtualKeyCode, text }
  }
  const number = /^F([1-9]|1\d|2[0-4])$/i.exec(alias)?.[1]
  if (number) {
    const key = `F${number}`
    return { key, code: key, windowsVirtualKeyCode: 111 + Number(number) }
  }
  if ([...alias].length !== 1) return undefined
  const upper = alias.toUpperCase()
  if (/^[A-Z]$/.test(upper)) {
    const windowsVirtualKeyCode = upper.charCodeAt(0)
    return {
      key: alias,
      code: `Key${upper}`,
      windowsVirtualKeyCode,
      text: alias,
    }
  }
  if (/^\d$/.test(alias)) {
    const windowsVirtualKeyCode = alias.charCodeAt(0)
    return {
      key: alias,
      code: `Digit${alias}`,
      windowsVirtualKeyCode,
      text: alias,
    }
  }
  const [code, windowsVirtualKeyCode] = PUNCTUATION[alias] ?? ["", 0]
  return { key: alias, code, windowsVirtualKeyCode, text: alias }
}

/** Reads a key with modifiers written before it, like `Control+A`. */
export function readChord(
  chord: string
): { key: Key; modifiers: Modifier[] } | undefined {
  // The last plus can be the key itself.
  const parts = /^(.*\+)?(\+|[^+]+)$/s.exec(chord)
  if (!parts?.[2]) return undefined
  const key = readKey(parts[2])
  const modifiers = (parts[1] ?? "")
    .split("+")
    .filter(Boolean)
    .map((name) => readKey(name.trim())?.key)
  const known: Modifier[] = []
  for (const name of modifiers) {
    if (
      name !== "Alt" &&
      name !== "Control" &&
      name !== "Meta" &&
      name !== "Shift"
    ) {
      return undefined
    }
    known.push(name)
  }
  return key && { key, modifiers: known }
}

/** The protocol's bits for the modifiers held. */
export function modifierBits(modifiers: readonly Modifier[]): number {
  const bits = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }
  return modifiers.reduce((all, one) => all | bits[one], 0)
}

export function heldModifiers(event: {
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}): Modifier[] {
  const held: Modifier[] = []
  if (event.altKey) held.push("Alt")
  if (event.ctrlKey) held.push("Control")
  if (event.metaKey) held.push("Meta")
  if (event.shiftKey) held.push("Shift")
  return held
}

/** Translates the viewer's primary shortcut key for Chromium on the host. */
export function keyForHost(
  key: Key,
  modifiers: Modifier[],
  viewerIsMac: boolean,
  hostIsMac: boolean
): { key: Key; modifiers: Modifier[] } {
  if (viewerIsMac === hostIsMac) return { key, modifiers }
  const from = viewerIsMac ? "Meta" : "Control"
  const to = hostIsMac ? "Meta" : "Control"
  const mapped = [
    ...new Set(
      modifiers.map((modifier) => (modifier === from ? to : modifier))
    ),
  ]
  if (key.key !== from) return { key, modifiers: mapped }
  return {
    key: {
      key: to,
      code: key.code.endsWith("Right") ? `${to}Right` : `${to}Left`,
      windowsVirtualKeyCode:
        to === "Control" ? 17 : key.code.endsWith("Right") ? 92 : 91,
    },
    modifiers: mapped,
  }
}

/**
 * The editing commands macOS gives these keys. Chromium leaves them to the
 * system there, and a page in the built-in browser never hears from it.
 */
export function editingCommands(
  key: string,
  modifiers: readonly Modifier[],
  isMac: boolean
): string[] {
  if (!isMac) return []
  const has = (one: Modifier) => modifiers.includes(one)
  const select = has("Shift") ? "AndModifySelection" : ""
  if (has("Meta") && !has("Alt") && !has("Control")) {
    const letter = key.toLowerCase()
    if (letter === "a") return ["selectAll"]
    if (letter === "z") return [has("Shift") ? "redo" : "undo"]
    if (letter === "c") return ["copy"]
    if (letter === "x") return ["cut"]
    const moves: Record<string, string> = {
      ArrowLeft: "moveToBeginningOfLine",
      ArrowRight: "moveToEndOfLine",
      ArrowUp: "moveToBeginningOfDocument",
      ArrowDown: "moveToEndOfDocument",
    }
    if (moves[key]) return [`${moves[key]}${select}`]
    if (key === "Backspace") return ["deleteToBeginningOfLine"]
  }
  if (has("Alt") && !has("Meta") && !has("Control")) {
    if (key === "ArrowLeft") return [`moveWordLeft${select}`]
    if (key === "ArrowRight") return [`moveWordRight${select}`]
    if (key === "Backspace") return ["deleteWordBackward"]
    if (key === "Delete") return ["deleteWordForward"]
  }
  return []
}
