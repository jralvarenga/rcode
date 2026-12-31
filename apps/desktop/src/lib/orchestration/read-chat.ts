import {
  describeDeletedSteps,
  toolSubject,
  toolVerb,
} from "@/lib/chat/activity"
import { listEdits } from "@/lib/chat/changes"
import { relativePath } from "@/lib/chat/workspaces"
import { withLineComments } from "@/lib/line-comments/format"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ChatTurn, Conversation, Prompt, ReplyPart } from "@/models/chat"

/** Most text one answer holds, so a page doesn't flood who reads it. */
const MAX_PAGE_CHARS = 40_000
/** Most text of one item in one answer. */
export const MAX_ITEM_CHARS = 20_000
/** What `after` takes to read a chat from its first message. */
export const START = "start"

/** One thing that was said or done in a chat. */
export type ChatItem = {
  /** Its message and its place in it, such as `3.0`. It never changes. */
  item: string
  type:
    | "message"
    | "answer"
    | "plan"
    | "page"
    | "steps"
    | "tool"
    | "subagent"
    | "notice"
    | "changes"
    | "error"
  /** Who sent a message, or the model that answered. */
  from?: string
  at: string
  text: string
  /** Whether more of it is still to come. */
  isRunning?: boolean
}

export type ChatPage = {
  items: (ChatItem & { nextTextOffset?: number })[]
  /** Pass it as `before` to go back. Missing at the start of the chat. */
  older?: string
  /** Pass it as `after` to go on. Missing at the end of the chat. */
  newer?: string
}

export type ChatPageOptions = {
  view: "messages" | "activity"
  limit: number
  maxChars: number
  before?: string
  after?: string
  /** Reads on from this message of the chat, counted from 0. */
  turn?: number
}

/**
 * Lists what was said in a chat, in order, and with `activity` also what its
 * agents did. Thoughts are left out.
 */
export function listItems(
  chat: Conversation,
  view: ChatPageOptions["view"]
): ChatItem[] {
  const folder = workFolder(chat)
  return chat.turns
    .flatMap((turn, index) => listTurn(turn, index, folder))
    .filter(
      ({ type, text }) =>
        text.trim() && (view === "activity" || !activityTypes.has(type))
    )
}

const activityTypes = new Set<ChatItem["type"]>([
  "steps",
  "tool",
  "subagent",
  "notice",
  "changes",
])

function listTurn(
  turn: ChatTurn,
  index: number,
  folder: string | undefined
): ChatItem[] {
  const { prompt, parts, model, startedAt, endedAt, error, isUndone } = turn
  const { deletedSteps } = turn
  const items: ChatItem[] = []
  const add = (
    place: number | string,
    at: number,
    item: Omit<ChatItem, "item" | "at">
  ) =>
    items.push({
      item: `${index}.${place}`,
      at: new Date(at).toISOString(),
      ...item,
    })
  if (prompt) {
    add(0, startedAt, {
      type: "message",
      from: senderOf(prompt),
      text: describePrompt(prompt),
    })
  }
  for (const [place, part] of parts.entries()) {
    const described = describePart(part, folder)
    if (!described) continue
    const from = described.type === "answer" ? model.name : undefined
    const isRunning =
      part.type === "tool"
        ? part.tool.status === "running"
        : turn.status === "running" && part.endedAt === undefined
    add(place + 1, part.startedAt, {
      ...described,
      from,
      isRunning: isRunning || undefined,
    })
  }
  // These close a reply, so nothing comes after the last item someone read. A
  // subagent can go on after its reply ended.
  if (turn.status === "running" || items.some(({ isRunning }) => isRunning)) {
    return items
  }
  if (deletedSteps) {
    add("deleted", endedAt ?? startedAt, {
      type: "notice",
      text: `[${describeDeletedSteps(deletedSteps)}. What this reply thought and ran before isn't kept.]`,
    })
  }
  const edits = listEdits(turn)
  if (edits.length) {
    const files = edits.map(({ path, change, added, removed, lines }) =>
      [
        `${change} ${relativePath(path, folder)} (+${added} -${removed})`,
        ...lines,
      ].join("\n")
    )
    if (isUndone) files.unshift("[The person undid these changes.]")
    add("changes", endedAt ?? startedAt, {
      type: "changes",
      text: files.join("\n\n"),
    })
  }
  if (error) add("error", endedAt ?? startedAt, { type: "error", text: error })
  return items
}

function senderOf({ sentBy, watch, guest }: Prompt): string {
  if (watch) return `rcode (${watch.title})`
  if (guest) return `guest (${guest.name})`
  if (!sentBy) return "person"
  const { kind, id, title, computerName } = sentBy
  if (kind === "outside") return `app outside rcode (${title})`
  if (kind === "workflow") return `workflow run ${id}`
  if (kind === "schedule") return `scheduled task ${id}`
  return computerName
    ? `agent of a chat on ${computerName}`
    : `agent of the chat ${id}`
}

function describePrompt({ text, attachments, lineComments }: Prompt): string {
  const written = withLineComments(text, lineComments)
  if (!attachments.length) return written
  const names = attachments.map(({ name }) => name).join(", ")
  return `${written}\n[Attached: ${names}]`
}

function describePart(
  part: ReplyPart,
  folder: string | undefined
): Pick<ChatItem, "type" | "text"> | undefined {
  switch (part.type) {
    case "text":
      return { type: "answer", text: part.text }
    case "planDocument":
      return { type: "plan", text: part.text }
    case "html":
      return { type: "page", text: `${part.title}\n${part.text}` }
    case "plan":
      return {
        type: "steps",
        text: part.steps
          .map(({ status, text }) => `${status}: ${text}`)
          .join("\n"),
      }
    case "tool": {
      const { tool } = part
      // A command is shown whole, and not only its first line.
      const subject =
        tool.kind === "command" ? tool.subject : toolSubject(tool, folder)
      return {
        type: "tool",
        text: [`${toolVerb(tool)} ${subject}`, tool.prompt, tool.output]
          .filter(Boolean)
          .join("\n"),
      }
    }
    case "subagentText":
      return { type: "subagent", text: part.text }
    case "notice":
      return { type: "notice", text: part.text }
    case "thinking":
      return undefined
  }
}

/**
 * Reads some items of a chat, in order: the latest ones, those next to one, or
 * those from a message on.
 * Fewer come back when they are long.
 */
export function readPage(
  chat: Conversation,
  { view, limit, maxChars, before, after, turn }: ChatPageOptions
): ChatPage {
  if ([before, after, turn].filter((at) => at !== undefined).length > 1) {
    throw new Error("Give only one of `before`, `after` and `turn`.")
  }
  if (turn !== undefined && turn >= chat.turns.length) {
    throw new Error(`The chat has ${chat.turns.length} messages, from 0.`)
  }
  // An item of the other view still has a place in this one.
  const every = listItems(chat, "activity")
  const shown = new Set(listItems(chat, view).map(({ item }) => item))
  const indexOf = (id: string) => {
    const index = every.findIndex(({ item }) => item === id)
    if (index < 0) throw new Error(missingItem(id))
    return index
  }
  const isForward = after !== undefined || turn !== undefined
  const startOf = () => {
    if (turn !== undefined) {
      const index = every.findIndex(
        ({ item }) => Number.parseInt(item, 10) >= turn
      )
      return index < 0 ? every.length : index
    }
    return !after || after === START ? 0 : indexOf(after) + 1
  }
  const isShown = ({ item }: ChatItem) => shown.has(item)
  const pool = isForward
    ? every.slice(startOf()).filter(isShown)
    : every
        .slice(0, before ? indexOf(before) : undefined)
        .filter(isShown)
        .reverse()

  const items: ChatPage["items"] = []
  let length = 0
  for (const item of pool.slice(0, limit)) {
    const cut = cutText(item, 0, maxChars)
    if (items.length && length + cut.text.length > MAX_PAGE_CHARS) break
    length += cut.text.length
    items.push(cut)
  }
  const hasMore = pool.length > items.length
  if (!isForward) items.reverse()
  const first = items[0]?.item
  const last = items.at(-1)?.item
  const all = every.filter(isShown)
  return {
    items,
    older: (isForward ? first !== all[0]?.item : hasMore) ? first : undefined,
    newer: (isForward ? hasMore : last !== all.at(-1)?.item) ? last : undefined,
  }
}

/** Reads one item from some point of its text on. */
export function readItem(
  chat: Conversation,
  id: string,
  offset: number
): ChatPage["items"][number] {
  const item = listItems(chat, "activity").find(({ item }) => item === id)
  if (!item) throw new Error(missingItem(id))
  if (offset && offset >= item.text.length) {
    throw new Error(`Its text ends at ${item.text.length}.`)
  }
  return cutText(item, offset, MAX_ITEM_CHARS)
}

function missingItem(id: string): string {
  return `The chat has no item ${JSON.stringify(id)}. It may have been replaced: read the latest ones again.`
}

function cutText(
  item: ChatItem,
  offset: number,
  length: number
): ChatPage["items"][number] {
  let end = offset + length
  if (end >= item.text.length) return { ...item, text: item.text.slice(offset) }
  // Half of an emoji is no character.
  if (/[\uD800-\uDBFF]/.test(item.text[end - 1] ?? "")) end -= 1
  return { ...item, text: item.text.slice(offset, end), nextTextOffset: end }
}
