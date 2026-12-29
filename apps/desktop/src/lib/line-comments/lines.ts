// Adapted from T3 Code (MIT). See THIRD_PARTY_NOTICES.
import type {
  FileDiffMetadata,
  SelectedLineRange,
  SelectionSide,
} from "@pierre/diffs"

import type { LineComment } from "@/models/line-comment"

/** A line as its diff or file shows it. */
export type ShownLine = {
  /** Missing in a file, where every line is just there. */
  mark?: "+" | "-" | " "
  text: string
  /**
   * Its number in each version. A line that is only in one has the number the
   * next line has in the other. Missing where the diff doesn't say.
   */
  old?: number
  new?: number
  /** Which part of the diff it's in. Lines of two parts aren't together. */
  part: number
}

/** The lines someone picked, by where the first and last ones are. */
export type Picked = { start: number; end: number }

const known = new WeakMap<FileDiffMetadata["hunks"], ShownLine[]>()

/** Every line a file's diff shows, from top to bottom. */
export function diffLines(file: FileDiffMetadata): ShownLine[] {
  const cached = known.get(file.hunks)
  if (cached) return cached
  const lines = file.hunks.flatMap((hunk, part) => {
    // A side without lines names the line before the hunk.
    let old = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0)
    let next = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0)
    let removed = hunk.deletionLineIndex
    let added = hunk.additionLineIndex
    const shown: ShownLine[] = []
    for (const block of hunk.hunkContent) {
      if (block.type === "context") {
        for (let line = 0; line < block.lines; line++) {
          const text = file.additionLines[added] ?? file.deletionLines[removed]
          shown.push({ mark: " ", text: bare(text), old, new: next, part })
          old++
          next++
          removed++
          added++
        }
        continue
      }
      for (let line = 0; line < block.deletions; line++) {
        const text = bare(file.deletionLines[removed++])
        shown.push({ mark: "-", text, old: old++, new: next, part })
      }
      for (let line = 0; line < block.additions; line++) {
        const text = bare(file.additionLines[added++])
        shown.push({ mark: "+", text, old, new: next++, part })
      }
    }
    return shown
  })
  known.set(file.hunks, lines)
  return lines
}

export function fileLines(text: string): ShownLine[] {
  const lines = text.split(/\r\n|\r|\n/)
  // What follows the last line break isn't a line.
  if (lines.length > 1 && !lines.at(-1)) lines.pop()
  return lines.map((text, index) => ({
    text,
    old: index + 1,
    new: index + 1,
    part: 0,
  }))
}

function bare(text = ""): string {
  return text.replace(/\r?\n$|\r$/, "")
}

/** Where the lines selected in a diff or file are, or nothing off the diff. */
export function pickLines(
  lines: readonly ShownLine[],
  range: SelectedLineRange
): Picked | undefined {
  const from = findLine(lines, range.start, range.side)
  const to = findLine(lines, range.end, range.endSide ?? range.side)
  if (from < 0 || to < 0) return undefined
  // Dragging up selects them the other way around.
  return { start: Math.min(from, to), end: Math.max(from, to) }
}

function findLine(
  lines: readonly ShownLine[],
  number: number,
  side: SelectionSide = "additions"
): number {
  return lines.findIndex((line) =>
    side === "deletions"
      ? line.mark !== "+" && line.old === number
      : line.mark !== "-" && line.new === number
  )
}

/** The side and number a comment on a line sits at. */
export function anchorOf(line: ShownLine): {
  side: SelectionSide
  lineNumber: number
} {
  return line.mark === "-"
    ? { side: "deletions", lineNumber: line.old ?? 0 }
    : { side: "additions", lineNumber: line.new ?? 0 }
}

/** How a diff marks lines as selected. */
export function rangeOf(
  lines: readonly ShownLine[],
  { start, end }: Picked
): SelectedLineRange | undefined {
  const [first, last] = [lines[start], lines[end]]
  if (!first || !last) return undefined
  const [from, to] = [anchorOf(first), anchorOf(last)]
  return {
    start: from.lineNumber,
    side: from.side,
    end: to.lineNumber,
    endSide: to.side,
  }
}

/** Names lines by their numbers, like `+12 to +15` or `L3`. */
export function labelLines(
  lines: readonly ShownLine[],
  { start, end }: Picked
): string {
  const picked = lines.slice(start, end + 1)
  const numbers = picked.map((line) =>
    line.mark === "-" ? line.old : line.new
  )
  const [first, last] = [numbers[0], numbers.at(-1)]
  if (first === undefined || last === undefined || first > last) {
    return picked.length === 1 ? "1 line" : `${picked.length} lines`
  }
  const mark = picked[0]?.mark
  const isSame = picked.every((line) => line.mark === mark)
  const sign = mark === undefined ? "L" : isSame ? mark.trim() : ""
  return first === last
    ? `${sign}${first}`
    : `${sign}${first} to ${sign}${last}`
}

/** Copies lines out of a diff, with a header for each of its parts. */
export function quoteLines(
  lines: readonly ShownLine[],
  { start, end }: Picked
): string {
  const picked = lines.slice(start, end + 1)
  return picked
    .flatMap((line, index) => {
      const text = `${line.mark ?? ""}${line.text}`
      const isNext = index > 0 && picked[index - 1]?.part === line.part
      if (line.mark === undefined || isNext) return [text]
      return [headerOf(picked.filter(({ part }) => part === line.part)), text]
    })
    .join("\n")
}

function headerOf(lines: readonly ShownLine[]): string {
  const [first] = lines
  const side = (key: "old" | "new", other: "+" | "-"): string => {
    const at = first?.[key]
    if (at === undefined) return "?"
    const count = lines.filter(({ mark }) => mark !== other).length
    // A side without lines names the one before, as diffs do.
    return `${count ? at : at - 1},${count}`
  }
  return `@@ -${side("old", "+")} +${side("new", "-")} @@`
}

/**
 * Finds the lines a comment quotes, since a diff read again can have moved
 * them: the nearest ones when there are several, or nothing once they changed.
 */
export function findQuoted(
  lines: readonly ShownLine[],
  { quote, index, language }: Pick<LineComment, "quote" | "index" | "language">
): Picked | undefined {
  const isDiff = lines.some(({ mark }) => mark !== undefined)
  if (lines.length > 0 && isDiff !== (language === "diff")) return undefined
  const quoted = quote
    .split("\n")
    .filter((line) => !isDiff || !line.startsWith("@@"))
  const matches = (start: number): boolean =>
    start >= 0 &&
    quoted.every((text, offset) => {
      const line = lines[start + offset]
      return line !== undefined && `${line.mark ?? ""}${line.text}` === text
    })
  if (!quoted.length) return undefined
  for (let distance = 0; distance < lines.length + index; distance++) {
    // Lines are added above more often than taken away.
    const start = [index + distance, index - distance].find(matches)
    if (start !== undefined) return { start, end: start + quoted.length - 1 }
  }
  return undefined
}
