import type { LucideIcon } from "lucide-react"

import { formatKey } from "@/lib/issues/trackers"
import { type Field, scoreFields, searchWords } from "@/lib/palette/match"
import { workplaceName } from "@/lib/projects/projects"
import type { ShortcutId } from "@/lib/shortcuts/registry"
import type { ListedChat } from "@/models/chat"
import type { IssueSummary } from "@/models/issue"
import type { MessageMatch } from "@/models/message-search"
import type { ListedProject, Project } from "@/models/project"
import type { PullRequestSummary } from "@/models/pull-request"

/** What the palette lists, in the order its tabs and groups have. */
export const paletteKinds = [
  "chats",
  "messages",
  "projects",
  "pullRequests",
  "issues",
  "actions",
] as const
export type PaletteKind = (typeof paletteKinds)[number]

export const paletteTabs = ["all", ...paletteKinds] as const
export type PaletteTab = (typeof paletteTabs)[number]

export const kindNames: Record<PaletteKind, string> = {
  chats: "Chats",
  messages: "Messages",
  projects: "Projects",
  pullRequests: "Pull requests",
  issues: "Issues",
  actions: "Actions",
}

/** Something to do, not to go back to. */
export type PaletteAction = {
  id: string
  title: string
  /** Where it is, like "Settings". */
  place?: string
  icon: LucideIcon
  /** Other words people search for. */
  keywords?: string
  shortcut?: ShortcutId
  /** Listed before anything is searched. */
  isSuggested?: boolean
  run: () => void
}

export type PaletteItem = { id: string } & (
  | { kind: "chats"; chat: ListedChat }
  | { kind: "messages"; chat: ListedChat; match: MessageMatch }
  | { kind: "projects"; project: ListedProject }
  | { kind: "pullRequests"; pullRequest: PullRequestSummary }
  | { kind: "issues"; issue: IssueSummary }
  | { kind: "actions"; action: PaletteAction }
)

export type PaletteGroup = {
  kind: PaletteKind
  heading: string
  items: PaletteItem[]
}

/** Everything there is to search, each the latest first. */
export type PaletteSources = {
  chats: readonly ListedChat[]
  matches: readonly MessageMatch[]
  projects: readonly ListedProject[]
  savedProjects: readonly Project[]
  pullRequests: readonly PullRequestSummary[]
  issues: readonly IssueSummary[]
  actions: readonly PaletteAction[]
  /** The chat on screen, which needs no way back to it. */
  currentId?: string
}

/** How many of each kind show beside the others. */
const limits: Record<PaletteKind, number> = {
  chats: 6,
  messages: 6,
  projects: 4,
  pullRequests: 4,
  issues: 4,
  actions: 5,
}
const RECENTS = 8
/** How many show in a tab of their own. */
const TAB_LIMIT = 50

/** What was typed, without the `>` that asks for actions only. */
export function readQuery(typed: string): {
  query: string
  isActionsOnly: boolean
} {
  const text = typed.trimStart()
  const isActionsOnly = text.startsWith(">")
  return {
    query: (isActionsOnly ? text.slice(1) : text).trim(),
    isActionsOnly,
  }
}

/** The tab an arrow key goes to, around the ends. */
export function nextTab(tab: PaletteTab, by: 1 | -1): PaletteTab {
  const { length } = paletteTabs
  return paletteTabs[(paletteTabs.indexOf(tab) + by + length) % length] ?? "all"
}

/** The groups a tab shows for a search, without the empty ones. */
export function groupItems(
  tab: PaletteTab,
  query: string,
  sources: PaletteSources
): PaletteGroup[] {
  const words = searchWords(query)
  const kinds = tab === "all" ? paletteKinds : [tab]
  return kinds.flatMap((kind) => {
    const isRecent = kind === "chats" && !words.length
    const limit = tab !== "all" ? TAB_LIMIT : isRecent ? RECENTS : limits[kind]
    // Projects, pull requests and issues have pages of their own to look through.
    const isLeftOut =
      tab === "all" &&
      !words.length &&
      (kind === "projects" || kind === "pullRequests" || kind === "issues")
    const items = isLeftOut ? [] : listItems(kind, words, tab, sources)
    if (!items.length) return []
    const heading = isRecent ? "Recents" : kindNames[kind]
    return [{ kind, heading, items: items.slice(0, limit) }]
  })
}

function listItems(
  kind: PaletteKind,
  words: readonly string[],
  tab: PaletteTab,
  sources: PaletteSources
): PaletteItem[] {
  switch (kind) {
    case "chats": {
      const place = ({ folder }: ListedChat) =>
        folder && workplaceName(sources.savedProjects, folder)
      const chats = words.length
        ? sources.chats
        : sources.chats.filter(
            ({ id, archivedAt }) => id !== sources.currentId && !archivedAt
          )
      const found = rank(chats, words, (chat) => [
        { text: chat.title, weight: 3 },
        { text: place(chat), weight: 1 },
        { text: chat.branch, weight: 1 },
      ])
      return archivedLast(found).map((chat) => ({
        kind,
        id: `chat:${chat.id}`,
        chat,
      }))
    }
    case "messages": {
      if (!words.length) return []
      // One that was just deleted can still be in the last answer.
      const chats = new Map(sources.chats.map((chat) => [chat.id, chat]))
      const found = sources.matches.flatMap((match) => {
        const chat = chats.get(match.chatId)
        return chat ? [{ chat, match, archivedAt: chat.archivedAt }] : []
      })
      return archivedLast(found).map(({ chat, match }) => ({
        kind,
        id: `message:${chat.id}`,
        chat,
        match,
      }))
    }
    case "projects":
      return rank(sources.projects, words, ({ name, folders }) => [
        { text: name, weight: 3 },
        { text: folders.join(" "), weight: 1 },
      ]).map((project) => ({ kind, id: `project:${project.id}`, project }))
    case "pullRequests":
      return rank(sources.pullRequests, words, (pullRequest) => [
        { text: pullRequest.title, weight: 3 },
        { text: `#${pullRequest.number}`, weight: 3 },
        { text: pullRequest.repository, weight: 1 },
        { text: pullRequest.headRef, weight: 1 },
        { text: pullRequest.author?.login, weight: 1 },
      ]).map((pullRequest) => ({
        kind,
        id: `pull-request:${pullRequest.url}`,
        pullRequest,
      }))
    case "issues":
      return rank(sources.issues, words, (issue) => [
        { text: issue.title, weight: 3 },
        { text: formatKey(issue), weight: 3 },
        { text: issue.place, weight: 1 },
        { text: issue.author?.login, weight: 1 },
      ]).map((issue) => ({ kind, id: `issue:${issue.url}`, issue }))
    case "actions": {
      const isShort = tab === "all" && !words.length
      const actions = isShort
        ? sources.actions.filter(({ isSuggested }) => isSuggested)
        : sources.actions
      return rank(actions, words, ({ title, place, keywords }) => [
        { text: title, weight: 3 },
        { text: place, weight: 1 },
        { text: keywords, weight: 1 },
      ]).map((action) => ({ kind, id: `action:${action.id}`, action }))
    }
  }
}

/** Keeps what fits every word, the best first and otherwise as it came. */
function rank<T>(
  rows: readonly T[],
  words: readonly string[],
  fieldsOf: (row: T) => Field[]
): T[] {
  if (!words.length) return [...rows]
  return rows
    .map((row) => ({ row, score: scoreFields(fieldsOf(row), words) }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .map(({ row }) => row)
}

function archivedLast<T extends { archivedAt?: Date }>(rows: T[]): T[] {
  return rows.toSorted(
    (a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt))
  )
}
