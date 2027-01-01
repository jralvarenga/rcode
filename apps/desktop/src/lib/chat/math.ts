/**
 * The parts of Markdown that matter for math, in order: a code fence, inline
 * code, an escaped sign, then math between `\[ \]`, `\( \)`, `$$ $$` and `$ $`.
 * A single dollar only counts when it hugs its content and no letter or digit
 * follows, which leaves prices and shell variables alone.
 */
const TOKENS =
  /(?<fence>^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*(?<ticks>`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?)??(?:\n[ \t>]*\k<ticks>[`~]*[ \t]*(?=\n|(?![\s\S]))|(?![\s\S])))|(?<code>(?<quote>`+)(?!`)[\s\S]*?[^`]\k<quote>(?!`))|(?<unclosed>`+[^`\n]*(?![\s\S]))|(?<escaped>\\[\\$`])|\\\[(?<display>[\s\S]+?)\\\]|\\\((?<inline>(?:(?!\n[ \t]*\n)[\s\S])+?)\\\)|\$\$(?<dollars>[\s\S]+?)\$\$|(?<![\w$])\$(?![\s$])(?<dollar>(?:\\.|[^$\n\\`])+?)(?<!\s)\$(?![\w$])|(?<open>\\\[|\\\(|\$\$)|(?<maybe>(?<![\w$])\$(?![\s\d$])[^\n$`]{0,80}$|[\\$]$)/gm

/** What a line starts with inside a quote or a list. */
const CONTAINER = /^(?:[ \t]|>)*(?:(?:[-*+]|\d+[.)])[ \t]+)?/

/**
 * Rewrites the ways agents mark math into the one the Markdown parser knows:
 * `$$` around it, on lines of their own for a displayed formula. While text is
 * streaming, it stops before a formula that isn't complete.
 */
export function prepareMath(markdown: string, isStreaming: boolean): string {
  let result = ""
  let position = 0
  const pattern = new RegExp(TOKENS)
  for (
    let match = pattern.exec(markdown);
    match;
    match = pattern.exec(markdown)
  ) {
    const { index } = match
    const [token] = match
    // Code that is still being written. In a finished text it's a stray mark.
    if (match.groups?.unclosed && !isStreaming) {
      pattern.lastIndex = index + token.lastIndexOf("`") + 1
      continue
    }
    // Part of a formula that was moved to its own lines.
    if (index < position) continue
    const { display, inline, dollars, dollar, open, maybe } = match.groups ?? {}
    result += markdown.slice(position, index)
    position = index + token.length

    if (open !== undefined || maybe !== undefined) {
      if (isStreaming && isAtEnd(markdown, index, open)) return result
      result += token
      continue
    }
    const formula = display ?? inline ?? dollars ?? dollar
    // Code and escaped signs stay as they are.
    if (formula === undefined) {
      result += token
      continue
    }
    const lineStart = markdown.lastIndexOf("\n", index - 1) + 1
    const before = markdown.slice(lineStart, index)
    const lineEnd = markdown.indexOf("\n", position)
    const after = markdown.slice(position, lineEnd < 0 ? undefined : lineEnd)
    const container = CONTAINER.exec(before)?.[0] ?? ""
    const startsLine = container.length === before.length

    if (
      display !== undefined ||
      (dollars !== undefined && startsLine && /^[ \t.,;]*$/.test(after))
    ) {
      const isInTable = before.trimStart().startsWith("|")
      if (isInTable) {
        result += toInline(`\\displaystyle ${display ?? dollars}`, true)
        continue
      }
      const prefix = container.replace(/[^>\s]/g, " ")
      // Only the marks of the quotes it's in: a formula can start with a `>`.
      const depth = container.split(">").length - 1
      const marks = new RegExp(`^(?:[ \\t]*>){0,${depth}}`)
      const lines = (display ?? dollars ?? "")
        .split("\n")
        .map((line, row) => (row ? line.replace(marks, "") : line).trim())
        .filter(Boolean)
      if (!startsLine) result = `${result.trimEnd()}\n${prefix}\n${prefix}`
      result += ["$$", ...lines, "$$"].join(`\n${prefix}`)
      if (after.trim()) {
        result += `\n${prefix}\n${prefix}`
        position += after.length - after.trimStart().length
      }
      continue
    }
    result += toInline(formula, before.trimStart().startsWith("|"))
  }
  return result + markdown.slice(position)
}

/** Writes a formula inside a line. A bare `|` would split a table's cell. */
function toInline(formula: string, isInTable: boolean): string {
  const line = formula.replace(/\s*\n\s*/g, " ").trim()
  return `$$${isInTable ? line.replace(/(?<!\\)\|/g, "\\vert{}") : line}$$`
}

/** Returns whether an unclosed mark can still get its other half. */
function isAtEnd(
  markdown: string,
  index: number,
  open: string | undefined
): boolean {
  // A formula ends before the next paragraph. Without this, a stray mark would
  // hide the rest of the reply until it's done.
  if (open === undefined) return !markdown.includes("\n", index)
  const paragraph = /\n[ \t]*\n/g
  paragraph.lastIndex = index
  return !paragraph.test(markdown)
}
