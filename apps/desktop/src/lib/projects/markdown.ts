const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/

/** Splits off the properties Obsidian keeps at the top of a file. */
export function splitFrontmatter(text: string): {
  frontmatter: string
  body: string
} {
  const frontmatter = FRONTMATTER.exec(text)?.[0] ?? ""
  return { frontmatter, body: text.slice(frontmatter.length) }
}

/** The marks a file uses, so an edit goes on with them. */
export function markdownStyle(text: string): {
  bullet: "-" | "*" | "+"
  emphasis: "*" | "_"
} {
  const bullet = /^\s*([-*+]) \S/m.exec(text)?.[1]
  return {
    bullet: bullet === "*" || bullet === "+" ? bullet : "-",
    emphasis: /(?:^|[\s(])_[^\s_]/m.test(text) ? "_" : "*",
  }
}

/** Past this many pairs of lines, comparing them would be felt. */
const MAX_PAIRS = 16_000_000

/**
 * Applies to `original` only what the person changed. The editor rewrites all
 * of a file its own way, without its comments. So this compares what it wrote
 * before the first change (`before`) with what it writes now (`after`), and
 * leaves every other line of the original as it was.
 */
export function mergeEdit(
  original: string,
  before: string,
  after: string
): string {
  const old = original.split("\n")
  const base = before.split("\n")
  const next = after.split("\n")
  const toOld = matchLines(base.map(looseKey), old.map(looseKey))
  const toNext = matchLines(base.map(rowKey), next.map(rowKey))

  const merged: string[] = []
  let [oldAt, baseAt, nextAt] = [0, 0, 0]
  // Goes from one line that all three have to the next one.
  for (let line = 0; line <= base.length; line++) {
    const isEnd = line === base.length
    const oldEnd = isEnd ? old.length : toOld[line]
    const nextEnd = isEnd ? next.length : toNext[line]
    if (oldEnd === undefined || nextEnd === undefined) continue
    const kept = old.slice(oldAt, oldEnd)
    const wrote = next.slice(nextAt, nextEnd)
    const isSame =
      wrote.map(rowKey).join("\n") ===
      base.slice(baseAt, line).map(rowKey).join("\n")
    merged.push(...(isSame ? kept : replaceLines(kept, wrote)))
    if (!isEnd) merged.push(old[oldEnd] ?? "")
    oldAt = oldEnd + 1
    baseAt = line + 1
    nextAt = nextEnd + 1
  }
  const text = tidyEdit(merged.join("\n"))
  return text.endsWith("\n") || !text ? text : `${text}\n`
}

/** For each line of `from`, the line of `to` that is the same, if any. */
function matchLines(
  from: readonly string[],
  to: readonly string[]
): (number | undefined)[] {
  const matches: (number | undefined)[] = Array(from.length).fill(undefined)
  let start = 0
  while (
    start < from.length &&
    start < to.length &&
    from[start] === to[start]
  ) {
    matches[start] = start
    start++
  }
  let fromEnd = from.length
  let toEnd = to.length
  while (
    fromEnd > start &&
    toEnd > start &&
    from[fromEnd - 1] === to[toEnd - 1]
  ) {
    fromEnd--
    toEnd--
    matches[fromEnd] = toEnd
  }

  // The longest run of lines both have, in the part that differs.
  const width = toEnd - start + 1
  const height = fromEnd - start + 1
  if (width * height > MAX_PAIRS) return matches
  const lengths = new Uint16Array(width * height)
  const at = (row: number, column: number) =>
    lengths[(row - start) * width + column - start] ?? 0
  for (let row = fromEnd - 1; row >= start; row--) {
    for (let column = toEnd - 1; column >= start; column--) {
      lengths[(row - start) * width + column - start] =
        from[row] === to[column]
          ? at(row + 1, column + 1) + 1
          : Math.max(at(row + 1, column), at(row, column + 1))
    }
  }
  let [row, column] = [start, start]
  while (row < fromEnd && column < toEnd) {
    if (from[row] === to[column]) matches[row++] = column++
    else if (at(row + 1, column) >= at(row, column + 1)) row++
    else column++
  }
  return matches
}

/** A table row without the padding that lines up its columns. */
function rowKey(line: string): string {
  if (!line.startsWith("|")) return line
  const row = line.trim().replace(/\s*\|\s*/g, "|")
  // The line under the header is as wide as its columns.
  return /^[|:-]+$/.test(row) ? row.replace(/-{2,}/g, "-") : row
}

/** What a line says, however its Markdown is written. */
function looseKey(line: string): string {
  return rowKey(line)
    .replace(/\\/g, "")
    .replace(/^(\s*)[*+] /, "$1- ")
    .replace(/_/g, "*")
    .replace(/\s+/g, " ")
    .trimEnd()
}

/**
 * Puts the new lines in place of the old ones, but keeps the HTML comments,
 * which the page can't show, and the blank lines above.
 */
function replaceLines(
  kept: readonly string[],
  wrote: readonly string[]
): string[] {
  const text = kept.join("\n")
  const above = /^(?:\s*<!--[\s\S]*?-->)*(?:[ \t]*\n)*/.exec(text)?.[0] ?? ""
  const below = text.slice(above.length).match(/<!--[\s\S]*?-->/g) ?? []
  const lines = above ? above.replace(/\n$/, "").split("\n") : []
  while (wrote[0] === "" && lines.at(-1) === "") lines.pop()
  return [...lines, ...wrote, ...below]
}

/**
 * Gives Obsidian back its `[[links]]`, outside of code, and drops the spaces at
 * the end of a line, which the editor writes as `&#x20;`.
 */
function tidyEdit(text: string): string {
  return replaceProse(text, (piece) =>
    piece
      .replace(/\\\[\\\[([^\]\n]+)\]\]/g, "[[$1]]")
      .replace(/!\\\[\\\[/g, "![[")
      .replace(/ *&#x20;$/, "")
  )
}

/**
 * Takes out the backslashes the editor puts before marks, outside of code, so
 * `snake\_case` reads as it was typed where Markdown isn't rendered. The same
 * goes for the links it makes of a bare address.
 */
export function dropEscapes(text: string): string {
  return replaceProse(text, (piece) =>
    piece
      .replace(/\\([!-/:-@[-`{-~])/g, "$1")
      .replace(/\[([^\]\n]+)\]\((?:mailto:|https?:\/\/)?\1\)/g, "$1")
  )
}

/** The HTML people write in Markdown, which the page can keep. */
const HTML =
  /^<(?:!--|\/?(?:a|b|blockquote|br|center|code|dd|del|details|div|dl|dt|em|h[1-6]|hr|i|img|ins|kbd|li|ol|p|picture|pre|q|s|samp|source|span|strong|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|var|video)(?=[\s/>]))/i

/**
 * Escapes each `<` that doesn't start HTML, outside of code, such as those of
 * `<me@site.com>` and `Array<string>`. The page takes them for tags and can't
 * open the text.
 */
export function escapeTags(text: string): string {
  return replaceProse(text, (piece) =>
    piece.replace(/\\?</g, (mark, at: number) =>
      mark === "<" && !HTML.test(piece.slice(at)) ? "\\<" : mark
    )
  )
}

/** Changes a text's lines, but not its code. */
function replaceProse(text: string, change: (piece: string) => string): string {
  let fence = ""
  return text
    .split("\n")
    .map((line) => {
      const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
      if (mark && !fence) fence = mark
      else if (mark && line.trim().startsWith(fence)) fence = ""
      if (fence || mark) return line
      // Every other piece is inline code, which says what it says.
      return line
        .split(/((?<!`)(`+)(?!`).+?(?<!`)\2(?!`))/)
        .map((piece, index) => {
          if (index % 3 === 2) return ""
          return index % 3 === 1 ? piece : change(piece)
        })
        .join("")
    })
    .join("\n")
}
