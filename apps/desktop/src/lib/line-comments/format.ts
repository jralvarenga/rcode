import type { LineComment } from "@/models/line-comment"

/** More than this says nothing the agent can't read in the file. */
const MAX_QUOTED_LINES = 200

/** The language to color a file in, by its extension. */
export function languageOf(path: string): string {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""
  // A patch opened as a file isn't a quote out of a diff.
  return extension === "diff" ? "patch" : extension
}

/** `1 line comment`, `2 line comments`. */
export function countLineComments(count: number): string {
  return `${count} line ${count === 1 ? "comment" : "comments"}`
}

/** What the agent reads: the message, and each comment with its lines. */
export function withLineComments(
  text: string,
  comments: readonly LineComment[] = []
): string {
  return [text, ...comments.map(describe)].filter(Boolean).join("\n\n")
}

function describe(comment: LineComment): string {
  const { path, label, text, quote, language } = comment
  const attributes = [
    ["file", path],
    ["lines", label],
    ["from", describePlace(comment)],
  ]
    .map(([name, value]) => `${name}="${escapeAttribute(value ?? "")}"`)
    .join(" ")
  const said = text || "[I only quoted these lines.]"
  const quoted = quote && `\n\n${fence(cut(quote), language)}`
  return `<line_comment ${attributes}>\n${said}${quoted}\n</line_comment>`
}

function describePlace({ place }: LineComment): string {
  if (place === "changes") return "the changes in this checkout"
  if (place === "file") return "the file as it is now"
  if (place.startsWith("reply:")) return "an edit you made or proposed"
  return `pull request ${place}`
}

/** The same in few words, for lists and apps that only show text. */
export function summarizeLineComments(
  comments: readonly LineComment[] = []
): string {
  return comments
    .map(({ path, label, text }) =>
      [`${path}:${label}`, text].filter(Boolean).join(" ")
    )
    .join("\n")
}

function cut(quote: string): string {
  const lines = quote.split("\n")
  const hidden = lines.length - MAX_QUOTED_LINES
  if (hidden <= 0) return quote
  return [...lines.slice(0, MAX_QUOTED_LINES), `… ${hidden} more lines`].join(
    "\n"
  )
}

/** Fences code with more backticks than it has in a row. */
function fence(code: string, language: string): string {
  const longest = Math.max(
    0,
    ...Array.from(code.matchAll(/`+/g), ([run]) => run.length)
  )
  const ticks = "`".repeat(Math.max(3, longest + 1))
  return `${ticks}${language}\n${code}\n${ticks}`
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll("\n", " ")
}
