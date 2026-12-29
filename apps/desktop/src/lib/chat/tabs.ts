import { create } from "zustand"

import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { readIssueUrl } from "@/lib/issues/links"

/**
 * The open tabs in the topbar, in order, like VS Code's editor tabs. A tab is
 * a chat id, a subagent's `chatId/agentId`, a pull request's or an
 * issue's link, or a page's
 * path (`/docs`, `/projects/<id>`, `/terminals/<id>`, `/workflows/<id>`,
 * `/workflows/runs/<id>`, `/browser/<id>`). What the page shows decides which
 * one is current, so tabs and navigation never disagree.
 *
 * A plain click opens what it points at in the preview tab: there is at most
 * one, its title is in italics, and the next plain click replaces it. A tab
 * opened on purpose (⌘-click, New chat, Keep open, or sending a message in
 * it) is kept until it's closed.
 */
export type Tabs = {
  ids: string[]
  /** The one tab the next plain click replaces, if any. */
  preview: string | undefined
}

type TabsState = Tabs & {
  /** What was closed last, newest first, to open again. */
  closed: string[]
}

const KEY = "rcode.tabs"
/** How many closed tabs can be opened again. */
const CLOSED_KEPT = 20

function readSaved(): Tabs {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]")
    // Before preview tabs, only the list was kept.
    const list = Array.isArray(value)
      ? value
      : value && typeof value === "object" && "ids" in value
        ? value.ids
        : []
    const ids = Array.isArray(list)
      ? [...new Set(list.filter((id): id is string => typeof id === "string"))]
      : []
    const preview =
      value && typeof value === "object" && "preview" in value
        ? value.preview
        : undefined
    return {
      ids,
      preview:
        typeof preview === "string" && ids.includes(preview)
          ? preview
          : undefined,
    }
  } catch {
    return { ids: [], preview: undefined }
  }
}

export const useTabStore = create<TabsState>(() => ({
  ...readSaved(),
  closed: [],
}))

useTabStore.subscribe(({ ids, preview }, previous) => {
  if (ids === previous.ids && preview === previous.preview) return
  try {
    localStorage.setItem(KEY, JSON.stringify({ ids, preview }))
  } catch {
    // Storage can be full or blocked; the tabs just aren't kept then.
  }
})

/**
 * Whether a tab is a pull request, which is known by its link on any host.
 * Chat ids never start with `https://`.
 */
export function isPullRequestTab(id: string): boolean {
  return id.startsWith("https://") && readPullRequestUrl(id) !== undefined
}

/** Whether a tab is an issue of any tracker, which is known by its link too. */
export function isIssueTab(id: string): boolean {
  return id.startsWith("https://") && readIssueUrl(id) !== undefined
}

/** The Knowledge page's tab. It shows the map that was open last. */
export const DOCS_TAB = "/docs"
export const DEVICES_TAB = "/devices"

/** A project page's tab. */
export function projectTab(projectId: string): string {
  return `/projects/${projectId}`
}

/** A terminal's tab. Closing it leaves the terminal running. */
export function terminalTab(terminalId: string): string {
  // The ones outside rcode are named after their device, like `pts/3`.
  return `/terminals/${encodeURIComponent(terminalId)}`
}

/** A workflow's tab. */
export function workflowTab(workflowId: string): string {
  return `/workflows/${workflowId}`
}

/** The tab of one run of a workflow. */
export function runTab(runId: string): string {
  return `/workflows/runs/${runId}`
}

/** The tab of a page in the built-in browser, which is kept by its chat. */
export function browserTab(tabId: string): string {
  return `/browser/${tabId}`
}

/** A plan's tab, which lasts as long as its chat. */
export function planTab(chatId: string, planId: string): string {
  return `/plans/${chatId}/${encodeURIComponent(planId)}`
}

/** A page that isn't a chat or a pull request, known by its path. */
export type PageTab =
  | { kind: "docs" }
  | { kind: "devices" }
  | { kind: "project"; projectId: string }
  | { kind: "terminal"; terminalId: string }
  | { kind: "workflow"; workflowId: string }
  | { kind: "run"; runId: string }
  | { kind: "plan"; chatId: string; planId: string }
  | { kind: "browser"; tabId: string }

/** Reads a page's tab, or nothing for a chat, subagent or pull request. */
export function readPageTab(id: string): PageTab | undefined {
  if (id === DEVICES_TAB) return { kind: "devices" }
  if (id === DOCS_TAB) return { kind: "docs" }
  const terminal = /^\/terminals\/([^/]+)$/.exec(id)
  if (terminal?.[1]) {
    return { kind: "terminal", terminalId: decodeURIComponent(terminal[1]) }
  }
  const run = /^\/workflows\/runs\/([^/]+)$/.exec(id)
  if (run?.[1]) return { kind: "run", runId: run[1] }
  const workflow = /^\/workflows\/([^/]+)$/.exec(id)
  if (workflow?.[1]) return { kind: "workflow", workflowId: workflow[1] }
  const browser = /^\/browser\/([^/]+)$/.exec(id)
  if (browser?.[1]) return { kind: "browser", tabId: browser[1] }
  const plan = /^\/plans\/([^/]+)\/([^/]+)$/.exec(id)
  if (plan?.[1] && plan[2]) {
    return {
      kind: "plan",
      chatId: plan[1],
      planId: decodeURIComponent(plan[2]),
    }
  }
  const project = /^\/projects\/([^/]+)$/.exec(id)
  return project?.[1] ? { kind: "project", projectId: project[1] } : undefined
}

/** Adds a tab after another one, or at the end. One already open stays put. */
export function insertTab(
  ids: readonly string[],
  id: string,
  after?: string
): string[] {
  if (ids.includes(id)) return [...ids]
  const at = after === undefined ? -1 : ids.indexOf(after)
  if (at < 0) return [...ids, id]
  return [...ids.slice(0, at + 1), id, ...ids.slice(at + 1)]
}

/**
 * Where the tabs go when the page moves from one tab to something else. What
 * has a tab already just switches to it. Anything new takes the preview tab's
 * place, or becomes the preview tab after the one it came from (at the end
 * from a page that isn't a tab, like Home).
 */
export function followPage(
  tabs: Tabs,
  from: string | undefined,
  to: string | undefined
): Tabs {
  const { ids, preview } = tabs
  if (to === undefined || ids.includes(to)) return tabs
  if (preview !== undefined && ids.includes(preview)) {
    return { ids: ids.map((id) => (id === preview ? to : id)), preview: to }
  }
  return { ids: insertTab(ids, to, from), preview: to }
}

/** Opens a tab to keep, after `after` when given. A preview one is kept. */
export function keepTabs(tabs: Tabs, id: string, after?: string): Tabs {
  return {
    ids: insertTab(tabs.ids, id, after),
    preview: tabs.preview === id ? undefined : tabs.preview,
  }
}

/** The tab that takes over when one closes: the next one, else the one before. */
export function neighborOf(
  ids: readonly string[],
  id: string
): string | undefined {
  const at = ids.indexOf(id)
  if (at < 0) return undefined
  return ids[at + 1] ?? ids[at - 1]
}

function sameTabs(a: Tabs, b: Tabs): boolean {
  return (
    a.preview === b.preview &&
    a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i])
  )
}

/** Applies a change to the tabs, leaving the store alone when nothing moved. */
function change(next: (tabs: Tabs) => Tabs): void {
  useTabStore.setState((state) => {
    const tabs = next(state)
    return sameTabs(tabs, state) ? {} : tabs
  })
}

/**
 * Opens a tab to keep without showing it, after `after` when given. A preview
 * tab with the same id is kept instead.
 */
export function openTab(id: string, after?: string): void {
  change((tabs) => keepTabs(tabs, id, after))
}

/** Keeps the preview tab, if it is this one, like a double-click on it. */
export function keepTab(id: string): void {
  change((tabs) =>
    tabs.preview === id ? { ...tabs, preview: undefined } : tabs
  )
}

/** Moves the tabs to follow the page. */
export function followTabs(from: string | undefined, to: string | undefined) {
  change((tabs) => followPage(tabs, from, to))
}

/** Closes tabs, remembering them so they can be opened again. */
export function closeTabs(close: readonly string[]): void {
  useTabStore.setState(({ ids, closed, preview }) => {
    const gone = ids.filter((id) => close.includes(id))
    if (gone.length === 0) return {}
    return {
      ids: ids.filter((id) => !close.includes(id)),
      preview:
        preview !== undefined && gone.includes(preview) ? undefined : preview,
      closed: [
        ...gone.reverse(),
        ...closed.filter((id) => !gone.includes(id)),
      ].slice(0, CLOSED_KEPT),
    }
  })
}

/** Takes the last closed tab that still exists, to open again. */
export function takeClosedTab(
  exists: (id: string) => boolean
): string | undefined {
  const { closed, ids } = useTabStore.getState()
  const id = closed.find((one) => exists(one) && !ids.includes(one))
  useTabStore.setState({
    closed: id ? closed.slice(closed.indexOf(id) + 1) : [],
  })
  return id
}

/** Puts the tabs in a new order, after one is dragged. */
export function reorderTabs(ids: string[]): void {
  useTabStore.setState({ ids })
}

/** Drops tabs whose chat is gone, without remembering them as closed. */
export function pruneTabs(exists: (id: string) => boolean): void {
  useTabStore.setState(({ ids, preview }) =>
    ids.every(exists)
      ? {}
      : {
          ids: ids.filter(exists),
          preview:
            preview !== undefined && exists(preview) ? preview : undefined,
        }
  )
}

/** The tabs whose title holds what was searched, in order, ignoring case. */
export function searchTabs(
  ids: readonly string[],
  titles: ReadonlyMap<string, string>,
  query: string
): string[] {
  const wanted = query.trim().toLowerCase()
  if (!wanted) return [...ids]
  return ids.filter((id) =>
    (titles.get(id) ?? "").toLowerCase().includes(wanted)
  )
}
