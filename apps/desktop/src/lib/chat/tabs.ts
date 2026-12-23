import { create } from "zustand"

/**
 * The chats and pull requests open as tabs in the topbar, in order, like a
 * browser's. A tab is a chat id or a pull request's link: what the page shows
 * decides which one is current, so tabs and navigation never disagree.
 */
type TabsState = {
  ids: string[]
  /** What was closed last, newest first, to open again. */
  closed: string[]
}

const KEY = "rcode.tabs"
/** How many closed tabs can be opened again. */
const CLOSED_KEPT = 20

function readSaved(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]")
    return Array.isArray(value)
      ? [...new Set(value.filter((id) => typeof id === "string"))]
      : []
  } catch {
    return []
  }
}

export const useTabStore = create<TabsState>(() => ({
  ids: readSaved(),
  closed: [],
}))

useTabStore.subscribe(({ ids }, previous) => {
  if (ids === previous.ids) return
  try {
    localStorage.setItem(KEY, JSON.stringify(ids))
  } catch {
    // Storage can be full or blocked; the tabs just aren't kept then.
  }
})

/** Whether a tab is a pull request, which is known by its GitHub link. */
export function isPullRequestTab(id: string): boolean {
  return id.startsWith("https://github.com/")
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
 * Where a tab's place goes when the page moves from one chat to another: the
 * current tab shows the new chat, like following a link in a browser. A chat
 * that is open already keeps its own tab, and one reached from a page that
 * isn't a tab, like Home, gets a new one. A pull request always gets its own,
 * and keeps it when a chat is opened from it.
 */
export function followPage(
  ids: readonly string[],
  from: string | undefined,
  to: string | undefined
): string[] {
  if (to === undefined || ids.includes(to)) return [...ids]
  const at = from === undefined ? -1 : ids.indexOf(from)
  if (at < 0) return [...ids, to]
  if ([from, to].some((id) => id !== undefined && isPullRequestTab(id))) {
    return insertTab(ids, to, from)
  }
  return ids.map((id, index) => (index === at ? to : id))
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

/** Opens a chat in a tab without showing it, after `after` when given. */
export function openTab(id: string, after?: string): void {
  useTabStore.setState(({ ids }) => ({ ids: insertTab(ids, id, after) }))
}

/** Moves the tabs to follow the page. */
export function followTabs(from: string | undefined, to: string | undefined) {
  useTabStore.setState(({ ids }) => {
    const next = followPage(ids, from, to)
    return next.length === ids.length && next.every((id, i) => id === ids[i])
      ? {}
      : { ids: next }
  })
}

/** Closes tabs, remembering them so they can be opened again. */
export function closeTabs(close: readonly string[]): void {
  useTabStore.setState(({ ids, closed }) => {
    const gone = ids.filter((id) => close.includes(id))
    if (gone.length === 0) return {}
    return {
      ids: ids.filter((id) => !close.includes(id)),
      closed: [
        ...gone.reverse(),
        ...closed.filter((id) => !gone.includes(id)),
      ].slice(0, CLOSED_KEPT),
    }
  })
}

/** Takes the last closed tab that still has a chat, to open again. */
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
  useTabStore.setState(({ ids, closed }) =>
    ids.every(exists) ? {} : { ids: ids.filter(exists), closed }
  )
}
