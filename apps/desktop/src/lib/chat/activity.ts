import {
  Bot,
  FilePen,
  FileText,
  Globe,
  type LucideIcon,
  Search,
  Terminal,
  Wrench,
} from "lucide-react"

import { findIntegration, type Integration } from "@/lib/chat/integrations"
import { isSubagentCall } from "@/lib/chat/subagents"
import { relativePath } from "@/lib/chat/workspaces"
import type { AgentTool, ToolKind } from "@/models/agents/session"
import type {
  HtmlPart,
  NoticePart,
  PlanDocumentPart,
  PlanPart,
  ReplyPart,
  TextPart,
  ThinkingPart,
  ToolPart,
} from "@/models/chat"

export type ActivityPart = ThinkingPart | ToolPart

/** A stretch of a reply: something to read, or work done between texts. */
export type ReplyBlock =
  | HtmlPart
  | TextPart
  | PlanPart
  | PlanDocumentPart
  | NoticePart
  | ActivityBlock
  | SubagentsBlock

/** Subagents the agent started one after another, where it started them. */
type SubagentsBlock = {
  type: "subagents"
  id: string
  parts: ToolPart[]
}

type ActivityBlock = {
  type: "activity"
  /** Names the gap between texts it fills, so it stays when parts drop out. */
  id: string
  startedAt: number
  parts: ActivityPart[]
}

/** Thoughts this short with nothing to read are only noise once over. */
const MIN_THOUGHT_MS = 1000

/** Joins the thoughts and tool calls between two texts into one block. */
export function toBlocks(parts: readonly ReplyPart[]): ReplyBlock[] {
  const blocks: ReplyBlock[] = []
  let gap = 0
  for (const [index, part] of parts.entries()) {
    // A subagent's own messages show in its tab.
    if (part.type === "subagentText") continue
    if (part.type === "tool" && isSubagentCall(part)) {
      const last = blocks.at(-1)
      if (last?.type === "subagents") last.parts.push(part)
      else blocks.push({ type: "subagents", id: part.id, parts: [part] })
      gap = index + 1
      continue
    }
    if (part.type !== "thinking" && part.type !== "tool") {
      if (part.type === "text" && !part.text.trim()) continue
      blocks.push(part)
      gap = index + 1
      continue
    }
    if (part.type === "tool" && part.tool.parentId) continue
    if (
      part.type === "thinking" &&
      !part.text.trim() &&
      part.endedAt &&
      part.endedAt - part.startedAt < MIN_THOUGHT_MS
    ) {
      continue
    }
    const last = blocks.at(-1)
    if (last?.type === "activity") last.parts.push(part)
    else {
      blocks.push({
        type: "activity",
        id: `gap-${gap}`,
        startedAt: part.startedAt,
        parts: [part],
      })
    }
  }
  return blocks
}

/** Stands for work that hasn't begun, and turns into it when it does. */
export function waitBlock(
  parts: readonly ReplyPart[],
  blocks: readonly ReplyBlock[],
  startedAt: number
): ReplyBlock {
  const last = blocks.at(-1)
  // A group of parts, like a branch of subagents, ends with its last one.
  const lastPart = last && "parts" in last ? last.parts.at(-1) : last
  const gap = parts.indexOf(lastPart as ReplyPart) + 1
  return { type: "activity", id: `gap-${gap}`, startedAt, parts: [] }
}

type ToolStyle = {
  icon: LucideIcon
  running: string
  done: string
  failed: string
  /** Counts them in a summary: "read 3 files". */
  count: (count: number) => string
}

const times = (one: string, many: string) => (count: number) =>
  count === 1 ? one : many.replace("#", String(count))

export const toolStyles: Record<ToolKind, ToolStyle> = {
  command: {
    icon: Terminal,
    running: "Running",
    done: "Ran",
    failed: "Failed to run",
    count: times("ran a command", "ran # commands"),
  },
  edit: {
    icon: FilePen,
    running: "Editing",
    done: "Edited",
    failed: "Failed to edit",
    count: times("edited a file", "edited # files"),
  },
  read: {
    icon: FileText,
    running: "Reading",
    done: "Read",
    failed: "Failed to read",
    count: times("read a file", "read # files"),
  },
  search: {
    icon: Search,
    running: "Searching for",
    done: "Searched for",
    failed: "Failed to search for",
    count: times("searched once", "searched # times"),
  },
  web: {
    icon: Globe,
    running: "Browsing",
    done: "Browsed",
    failed: "Failed to browse",
    count: times("looked up a page", "looked up # pages"),
  },
  agent: {
    icon: Bot,
    running: "Delegating",
    done: "Delegated",
    failed: "Failed to delegate",
    count: times("used a subagent", "used # subagents"),
  },
  other: {
    icon: Wrench,
    running: "Using",
    done: "Used",
    failed: "Failed to use",
    count: times("used a tool", "used # tools"),
  },
}

/** Says what a call does or did, before its subject. */
export function toolVerb({ kind, status }: AgentTool): string {
  const style = toolStyles[kind]
  if (status === "running") return style.running
  if (status === "done") return style.done
  return status === "declined" ? "Declined" : style.failed
}

/** Names what a call works on, with paths relative to the project. */
export function toolSubject(
  tool: Pick<AgentTool, "kind" | "subject" | "integration">,
  folder: string | undefined
): string {
  const { kind, subject } = tool
  const integration = findIntegration(tool)
  if (integration) return `${integration.name} · ${integration.action}`
  if (kind !== "edit" && kind !== "read") {
    const line = subject.split("\n")[0] ?? ""
    // rcode's own tools, such as "rcode · delegate_task".
    return line.startsWith("rcode · ") ? line.replaceAll("_", " ") : line
  }
  return subject
    .split(", ")
    .map((path) => relativePath(path, folder))
    .join(", ")
}

/** Whether a call did its work, so a summary counts it. */
function isCounted({ status }: AgentTool): boolean {
  return status !== "declined" && status !== "failed"
}

/** The integrations finished work used, once each, in order. */
export function listIntegrations(
  parts: readonly ActivityPart[]
): Integration[] {
  const used = new Map<string, Integration>()
  for (const part of parts) {
    if (part.type !== "tool" || !isCounted(part.tool)) continue
    const integration = findIntegration(part.tool)
    if (integration && !used.has(integration.name)) {
      used.set(integration.name, integration)
    }
  }
  return [...used.values()]
}

const names = new Intl.ListFormat("en")

/** Sums up finished work: "used Vercel integration, read 3 files". */
export function summarize(parts: readonly ActivityPart[]): string {
  const counts = new Map<ToolKind, number>()
  for (const part of parts) {
    if (part.type !== "tool") continue
    const { kind, diffs } = part.tool
    if (!isCounted(part.tool) || findIntegration(part.tool)) continue
    const count = kind === "edit" ? Math.max(1, diffs.length) : 1
    counts.set(kind, (counts.get(kind) ?? 0) + count)
  }
  const labels = [...counts].map(([kind, count]) =>
    toolStyles[kind].count(count)
  )
  const used = listIntegrations(parts).map(({ name }) => name)
  if (used.length) {
    const noun = used.length === 1 ? "integration" : "integrations"
    labels.unshift(`used ${names.format(used)} ${noun}`)
  }
  return labels.join(", ")
}

/** Says how many steps of a reply were deleted to save space. */
export function describeDeletedSteps(count: number): string {
  return count === 1
    ? "Deleted a step to save space"
    : `Deleted ${count} steps to save space`
}

/** Adds up the lines a set of edits changed. */
export function countLines(tools: readonly AgentTool[]): {
  added: number
  removed: number
} {
  const diffs = tools
    .filter(({ status }) => status === "done" || status === "running")
    .flatMap((tool) => tool.diffs)
  return {
    added: diffs.reduce((sum, diff) => sum + diff.added, 0),
    removed: diffs.reduce((sum, diff) => sum + diff.removed, 0),
  }
}

/** Formats a duration the way it's said: "4s", "2m 5s". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
