import type { Mention, PromptMode } from "@/models/chat"

/**
 * Two glyphs reserve room for the icon and its gap in the textarea.
 * The composer draws the icon over the invisible glyphs.
 * The word joiner keeps the icon space next to its label.
 */
export const ICON_SPACE = "Wt\u2060"

/** Gives saved drafts the current icon spacing without changing caret offsets. */
export function normalizeIconSpace(text: string): string {
  return text.replace(
    /(?:\u2007\u2007\u2007|(?:[\u2007\u2003]\u2003|WW)\u2060)/g,
    ICON_SPACE
  )
}
/** Saves the invisible marker so display glyphs stay out of draft titles. */
export function storeIconSpace(text: string): string {
  return text.replaceAll(ICON_SPACE, "\u2003\u2003\u2060")
}

const NO_BREAK = "\u00a0"

export const modeMentions: Record<PromptMode, Mention> = {
  plan: { kind: "mode", id: "plan", name: "Plan" },
  ask: { kind: "mode", id: "ask", name: "Ask" },
  goal: { kind: "mode", id: "goal", name: "Goal" },
}

export type TextPiece = { text: string; offset: number; mention?: Mention }
export type Range = { start: number; end: number }

/** How a mention is written in the composer. */
export function toToken({ name }: Pick<Mention, "name">): string {
  return ICON_SPACE + name.trim().replace(/\s+/g, NO_BREAK)
}

/** How a mention is written in a message that was sent. */
export function toReference({ kind, id, name }: Mention): string {
  if (kind === "skill") return `$${name}`
  if (kind === "command") return `/${name}`
  return `@${kind === "file" ? id : name}`
}

export function isSameMention(a: Mention, b: Mention): boolean {
  return a.kind === b.kind && a.id === b.id && a.agent === b.agent
}

/** Cuts a text where the mentions are written, the longest names first. */
function split(
  text: string,
  mentions: readonly Mention[],
  write: (mention: Mention) => string,
  checkBoundaries = false
): TextPiece[] {
  const written = mentions
    .map((mention) => ({ mention, token: write(mention) }))
    .filter(({ token }) => token.length > 0)
    .sort((a, b) => b.token.length - a.token.length)
  const pieces: TextPiece[] = []
  let plain = ""
  let at = 0
  while (at < text.length) {
    const found = written.find(
      ({ token }) =>
        text.startsWith(token, at) &&
        (!checkBoundaries ||
          ((at === 0 || !/[\w/@$]/.test(text[at - 1] ?? "")) &&
            !/[\w/:-]/.test(text[at + token.length] ?? "")))
    )
    if (!found) {
      plain += text[at]
      at += 1
      continue
    }
    if (plain) pieces.push({ text: plain, offset: at - plain.length })
    plain = ""
    pieces.push({ text: found.token, mention: found.mention, offset: at })
    at += found.token.length
  }
  if (plain) pieces.push({ text: plain, offset: at - plain.length })
  return pieces
}

/** The composer's text in pieces, with its tokens apart. */
export function splitTokens(
  text: string,
  mentions: readonly Mention[]
): TextPiece[] {
  if (!mentions.length) {
    return text ? [{ text, offset: 0 }] : []
  }
  return split(normalizeIconSpace(text), mentions, toToken)
}

/** A sent message in pieces, with what it refers to apart. */
export function splitReferences(
  text: string,
  mentions: readonly Mention[] = []
): TextPiece[] {
  const named = mentions.filter(({ kind }) => kind !== "mode")
  return named.length
    ? split(text, named, toReference, true)
    : [{ text, offset: 0 }]
}

/** Where the tokens are, to move and delete each as one thing. */
export function findTokens(
  text: string,
  mentions: readonly Mention[]
): Range[] {
  const ranges: Range[] = []
  let at = 0
  for (const piece of splitTokens(text, mentions)) {
    const end = at + piece.text.length
    if (piece.mention) ranges.push({ start: at, end })
    at = end
  }
  return ranges
}

/** Takes away what is left of a token that was cut into. */
export function dropBrokenTokens(
  text: string,
  mentions: readonly Mention[]
): string {
  if (!text.includes("\u2007") && !text.includes(ICON_SPACE)) return text
  return splitTokens(text, mentions)
    .map((piece) =>
      piece.mention
        ? piece.text
        : piece.text.replaceAll(ICON_SPACE, "").replaceAll("\u2007", "")
    )
    .join("")
}

/** Takes the mode out of a text, since a message only has one. */
export function withoutModes(
  text: string,
  mentions: readonly Mention[]
): string {
  const pieces = splitTokens(text, mentions)
  return pieces
    .map((piece, index) => {
      if (piece.mention?.kind === "mode") return ""
      // The space that set it apart goes with it.
      const follows = pieces[index - 1]?.mention?.kind === "mode"
      return follows ? piece.text.replace(/^ /, "") : piece.text
    })
    .join("")
}

export type Written = {
  text: string
  mentions?: Mention[]
  mode?: PromptMode
}

/** Turns what the composer holds into the message to send. */
export function readTokens(
  text: string,
  mentions: readonly Mention[] = []
): Written {
  const pieces = splitTokens(text, mentions)
  const picked: Mention[] = []
  let mode: PromptMode | undefined
  for (const { mention } of pieces) {
    if (!mention) continue
    if (mention.kind === "mode") mode = mention.id as PromptMode
    else if (!picked.some((one) => isSameMention(one, mention))) {
      picked.push(mention)
    }
  }
  const body = splitTokens(withoutModes(text, mentions), mentions)
    .map((piece) => (piece.mention ? toReference(piece.mention) : piece.text))
    .join("")
    .replaceAll("\u2007", "")
    .trim()
  return { text: body, mode, mentions: picked.length ? picked : undefined }
}

/** The mentions a message still names, after its text was edited. */
export function keptMentions(
  text: string,
  mentions: readonly Mention[] | undefined
): Mention[] {
  const pieces = splitReferences(text, mentions)
  return (mentions ?? []).filter((mention) =>
    pieces.some(
      (piece) => piece.mention && isSameMention(piece.mention, mention)
    )
  )
}

export type ComposerTrigger = Range & {
  kind: "files" | "skills" | "commands"
  query: string
}

/** Finds a picker prefix next to the caret without matching email addresses. */
export function composerTrigger(
  text: string,
  caret: number
): ComposerTrigger | undefined {
  const before = text.slice(0, caret)
  const match = /(?:^|\s)([@$/])([^\s\u2007\u00a0]*)$/.exec(before)
  if (
    !match ||
    (match[1] === "/" && before.trimStart() !== match[0].trimStart())
  )
    return undefined
  const kind =
    match[1] === "@" ? "files" : match[1] === "$" ? "skills" : "commands"
  const prefix = match[0].trimStart()
  return {
    kind,
    start: caret - prefix.length,
    end:
      caret + (text.slice(caret).match(/^[^\s\u2007\u00a0]*/)?.[0].length ?? 0),
    query: match[2] ?? "",
  }
}
