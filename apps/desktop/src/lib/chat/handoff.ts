import { toolSubject, toolVerb } from "@/lib/chat/activity"
import { agentNames } from "@/lib/chat/options"
import { relativePath } from "@/lib/chat/workspaces"
import { withLineComments } from "@/lib/line-comments/format"
import { captureNote } from "@/lib/window-capture/note"
import type { FileDiff } from "@/models/agents/session"
import type { ChatAttachment, ChatTurn, ReplyPart } from "@/models/chat"

const MAX_CHARS = 24_000
const MAX_SUBJECT_CHARS = 300
/** The end of a failed command, which says what went wrong. */
const MAX_FAILURE_CHARS = 600

/**
 * Tells an agent that joins a chat everything that happened before it
 * (FR-CH-2): what was said, what was done and where it stopped. A long chat
 * keeps its latest messages, along with the files that came with them.
 */
export function withHandoff(
  text: string,
  earlier: readonly ChatTurn[],
  folder?: string
): { text: string; attachments: ChatAttachment[] } {
  const said: string[] = []
  const attachments: ChatAttachment[] = []
  let length = 0
  for (const turn of earlier.toReversed()) {
    const files = turn.prompt?.attachments ?? []
    const entry = describeTurn(turn, folder)
    if (!entry) continue
    const isTooLong = length + entry.length > MAX_CHARS
    if (isTooLong && said.length) break
    // The end of a very long message is better than nothing.
    said.unshift(isTooLong ? `…${entry.slice(-MAX_CHARS)}` : entry)
    attachments.unshift(...files)
    if (isTooLong) break
    length += entry.length
  }
  if (!said.length) return { text, attachments }
  const context = `<earlier_conversation>\nYou are continuing this conversation. Notes in [brackets] say what the assistant did. That work is already done, so build on it instead of repeating it.\n\n${said.join("\n\n")}\n</earlier_conversation>`
  return { text: `${context}\n\n${text}`, attachments }
}

function describeTurn(turn: ChatTurn, folder: string | undefined): string {
  const { prompt, model, parts, changes, status, error, isUndone } = turn
  const lines = parts.flatMap((part) => describePart(part, folder) ?? [])
  if (status === "interrupted") {
    lines.push("[The user stopped this before it was finished]")
  }
  if (changes?.length) {
    lines.push(`[Files changed: ${describeDiffs(changes, folder)}]`)
  }
  if (isUndone) lines.push("[The user undid these file changes]")
  if (status === "failed") lines.push(`[This failed: ${error ?? "no reason"}]`)
  return [
    prompt &&
      `User: ${withLineComments(prompt.text, prompt.lineComments)}${nameFiles(prompt.attachments)}`,
    lines.length &&
      `Assistant (${agentNames[model.agent]}, ${model.name}): ${lines.join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

function describePart(
  part: ReplyPart,
  folder: string | undefined
): string | undefined {
  if (part.type === "text") return part.text.trim() || undefined
  if (part.type === "html")
    return `[Interactive page: ${part.title}]\n${part.text}`
  if (part.type === "plan") {
    const steps = part.steps.map(({ text, status }) => `${status}: ${text}`)
    return `[Plan: ${steps.join("; ")}]`
  }
  if (part.type === "planDocument") {
    return `[Plan it wrote for the user to read:]\n${part.text.trim()}`
  }
  // What a subagent did is in the answer of the call that started it.
  if (part.type !== "tool" || part.tool.parentId) return undefined
  const { tool } = part
  const subject = describeDiffs(tool.diffs, folder) || toolSubject(tool, folder)
  const output =
    tool.status === "failed" && tool.output?.trim().slice(-MAX_FAILURE_CHARS)
  return `[${toolVerb(tool)} ${subject.slice(0, MAX_SUBJECT_CHARS)}${output ? `:\n${output}` : ""}]`
}

function describeDiffs(
  diffs: readonly FileDiff[],
  folder: string | undefined
): string {
  return diffs
    .map(
      ({ path, added, removed }) =>
        `${relativePath(path, folder)} (+${added} -${removed})`
    )
    .join(", ")
}

function nameFiles(files: readonly ChatAttachment[]): string {
  if (!files.length) return ""
  const captures = files.flatMap((file) => captureNote(file) ?? [])
  return [
    `\n[Attached: ${files.map(({ name }) => name).join(", ")}]`,
    ...captures,
  ].join("\n")
}
