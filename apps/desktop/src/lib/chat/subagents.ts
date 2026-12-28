import { isPullRequestTab, readPageTab } from "@/lib/chat/tabs"
import type {
  ChatTurn,
  Conversation,
  ReplyPart,
  SubagentTextPart,
  ToolPart,
} from "@/models/chat"

/**
 * A subagent's tab is its chat's id and the id of the call that started it.
 * Chat ids never hold the separator, and call ids may.
 */
const SEPARATOR = "/"

export function subagentTab(chatId: string, agentId: string): string {
  return `${chatId}${SEPARATOR}${agentId}`
}

/** Reads a tab: a chat, a subagent of one, or a pull request as it is. */
export function parseTab(tab: string): { chatId: string; agentId?: string } {
  const at = tab.indexOf(SEPARATOR)
  if (at < 0 || isPullRequestTab(tab) || readPageTab(tab)) {
    return { chatId: tab }
  }
  return { chatId: tab.slice(0, at), agentId: tab.slice(at + 1) }
}

/** What a subagent did and said, in order. */
export type SubagentStep = ToolPart | SubagentTextPart

export type Subagent = {
  part: ToolPart
  turn: ChatTurn
  steps: SubagentStep[]
}

/** Whether a part starts a subagent of the reply itself, not of another. */
export function isSubagentCall(part: ReplyPart): boolean {
  return (
    part.type === "tool" && part.tool.kind === "agent" && !part.tool.parentId
  )
}

/** What belongs to the subagent a call started. */
export function stepsOf(
  parts: readonly ReplyPart[],
  agentId: string
): SubagentStep[] {
  return parts.filter(
    (part): part is SubagentStep =>
      (part.type === "tool" && part.tool.parentId === agentId) ||
      (part.type === "subagentText" && part.parentId === agentId)
  )
}

/** The chats' tabs among the open ones, with their subagents', plans' and side chats'. */
export function tabsOf(
  open: readonly string[],
  chatIds: readonly string[]
): string[] {
  return [
    ...chatIds,
    ...open.filter((tab) => {
      const page = readPageTab(tab)
      if (page?.kind === "plan" || page?.kind === "side") {
        return chatIds.includes(page.chatId)
      }
      const { chatId, agentId } = parseTab(tab)
      return agentId !== undefined && chatIds.includes(chatId)
    }),
  ]
}

/** The call that started a subagent of a chat, without what it did. */
export function findSubagentCall(
  chat: Conversation,
  agentId: string
): { part: ToolPart; turn: ChatTurn } | undefined {
  for (const turn of chat.turns) {
    const part = turn.parts.find(
      (part): part is ToolPart => part.type === "tool" && part.id === agentId
    )
    if (part?.tool.kind === "agent") return { part, turn }
  }
  return undefined
}

/** Finds a subagent of a chat by the call that started it. */
export function findSubagent(
  chat: Conversation,
  agentId: string
): Subagent | undefined {
  const found = findSubagentCall(chat, agentId)
  if (!found) return undefined
  return { ...found, steps: stepsOf(found.turn.parts, agentId) }
}

/**
 * The subagents of a chat still at work, the ones that went on after their
 * reply too.
 */
export function runningSubagents(chat: Conversation): ToolPart[] {
  return chat.turns.flatMap(({ parts }) =>
    parts.filter(
      (part): part is ToolPart =>
        part.type === "tool" &&
        isSubagentCall(part) &&
        part.tool.status === "running"
    )
  )
}

/** Names a subagent: what it was asked to do, or its kind. */
export function subagentTitle({ tool }: ToolPart): string {
  return tool.subject.split("\n")[0]?.trim() || tool.agent || "Subagent"
}
