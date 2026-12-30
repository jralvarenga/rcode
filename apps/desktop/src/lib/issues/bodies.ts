import {
  adfToMarkdown,
  hasUnwritableContent,
  markdownToAdf,
} from "@/lib/issues/adf"
import type { IssueDetail } from "@/models/issue"

type Format = IssueDetail["format"]

/** What someone wrote on a tracker, as Markdown. */
export function toMarkdown(source: string, format: Format): string {
  if (format === "markdown") return source.replaceAll("\r\n", "\n")
  return adfToMarkdown(readDocument(source))
}

/** Markdown, as the tracker keeps it. Nothing written stays nothing. */
export function fromMarkdown(text: string, format: Format): string {
  if (format === "markdown" || !text.trim()) return text
  return JSON.stringify(markdownToAdf(text))
}

/**
 * Whether the text can be written back whole. A Jira description can hold
 * pictures, panels and mentions that Markdown has no words for, and saving it
 * would drop them.
 */
export function canRewrite(source: string, format: Format): boolean {
  return format === "markdown" || !hasUnwritableContent(readDocument(source))
}

function readDocument(source: string): unknown {
  if (!source) return null
  try {
    return JSON.parse(source)
  } catch {
    return source
  }
}
