import { create } from "zustand"

import type { PageState, Point } from "@/lib/browser/page"
import { FILL, type Size } from "@/lib/browser/viewport"
import { invoke, onLeaving } from "@/lib/host/host"
import { sharedStorage } from "@/lib/host/shared-storage"
import {
  type SavedBrowser,
  type SavedBrowserTab,
  savedBrowserSchema,
} from "@/models/browser"

export type BrowserTab = SavedBrowserTab & {
  /** What its page says, while the browser has it open. */
  page?: PageState
  /** Its page in the browser, to watch it. */
  session?: string
  /** The page's size now, in CSS pixels. */
  size?: Size
  /** Why it isn't open, when opening it failed. */
  failure?: string
  colorScheme?: "system" | "light" | "dark"
  /** Where the agent's pointer is, and the click it made there last. */
  pointer?: Point & { clicks: number }
  /** Whether an agent is doing something in it right now. */
  isAgentActing?: boolean
  /** Whether the person just opened it, to type where it goes. */
  wantsAddress?: boolean
  recording?: { startedAt: number; by: "agent" | "person" }
}

export type BrowserStatus =
  | { kind: "off" }
  | { kind: "installing"; received: number; total: number }
  | { kind: "starting" }
  | { kind: "running" }

export type BrowserState = {
  tabs: BrowserTab[]
  current: Record<string, string>
  recent: SavedBrowser["recent"]
  status: BrowserStatus
}

const KEY = "rcode.browser"
const MAX_RECENT = 8

function readSaved(): SavedBrowser {
  try {
    const parsed = savedBrowserSchema.safeParse(
      JSON.parse(sharedStorage.getItem(KEY) ?? "null")
    )
    if (parsed.success) return parsed.data
  } catch {
    // Storage can be blocked, and then nothing was kept.
  }
  return { tabs: [], current: {}, recent: [] }
}

/** The tabs of the built-in browser. Each belongs to the chat it's from. */
export const useBrowserStore = create<BrowserState>(() => ({
  ...readSaved(),
  status: { kind: "off" },
}))

let saved = ""
let isShared = false
let writing: Promise<void> | undefined

/** Reads the host's list before the window or engine resumes its chats. */
export function reloadBrowserTabs(): void {
  isShared = true
  const state = readSaved()
  saved = JSON.stringify(state)
  useBrowserStore.setState(state)
}

onLeaving(async () => {
  await writing
})

useBrowserStore.subscribe(({ tabs, current, recent }) => {
  const next = JSON.stringify({
    tabs: tabs.map(({ id, chatId, url, title, viewport }) => ({
      id,
      chatId,
      url,
      title,
      viewport,
    })),
    current,
    recent,
  } satisfies SavedBrowser)
  // Most changes are about what a page does right now, which isn't kept.
  if (next === saved) return
  saved = next
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // The host can still keep the list if the browser cannot store it.
  }
  if (isShared && !writing) {
    writing = (async () => {
      let written: string
      do {
        written = saved
        await invoke("save_shared_storage", { key: KEY, value: written })
      } while (saved !== written)
    })()
      .catch(() => undefined)
      .finally(() => {
        writing = undefined
      })
  }
})

export function findTab(id: string | undefined): BrowserTab | undefined {
  return useBrowserStore.getState().tabs.find((tab) => tab.id === id)
}

export function tabsOf(
  { tabs }: Pick<BrowserState, "tabs">,
  chatId: string
): BrowserTab[] {
  return tabs.filter((tab) => tab.chatId === chatId)
}

/** The tab a chat's panel shows: the one chosen last, or its last one. */
export function currentTabOf(
  state: Pick<BrowserState, "tabs" | "current">,
  chatId: string
): BrowserTab | undefined {
  const own = tabsOf(state, chatId)
  return own.find(({ id }) => id === state.current[chatId]) ?? own.at(-1)
}

export function changeTab(id: string, change: Partial<BrowserTab>): void {
  useBrowserStore.setState(({ tabs }) => ({
    tabs: tabs.map((tab) => (tab.id === id ? { ...tab, ...change } : tab)),
  }))
}

/** Adds a tab for a chat and shows it in the chat's panel. */
export function addTab(chatId: string, url: string, isShown = true): string {
  const id = crypto.randomUUID()
  useBrowserStore.setState(({ tabs, current }) => ({
    tabs: [...tabs, { id, chatId, url, title: "", viewport: FILL }],
    current: isShown ? { ...current, [chatId]: id } : current,
  }))
  return id
}

export function selectTab({ id, chatId }: { id: string; chatId: string }) {
  useBrowserStore.setState(({ current }) => ({
    current: { ...current, [chatId]: id },
  }))
}

/** Moves a page to the place of another one of its chat. */
export function moveTab(id: string, to: string): void {
  useBrowserStore.setState(({ tabs }) => {
    const from = tabs.findIndex((tab) => tab.id === id)
    const at = tabs.findIndex((tab) => tab.id === to)
    const tab = tabs[from]
    if (!tab || at < 0 || from === at || tabs[at]?.chatId !== tab.chatId) {
      return {}
    }
    const next = tabs.filter((one) => one !== tab)
    next.splice(at, 0, tab)
    return { tabs: next }
  })
}

/** Takes a tab out. The chat's panel goes on to the one beside it. */
export function dropTab(id: string): void {
  useBrowserStore.setState(({ tabs, current }) => {
    const tab = tabs.find((one) => one.id === id)
    if (!tab) return {}
    const own = tabs.filter(({ chatId }) => chatId === tab.chatId)
    const at = own.indexOf(tab)
    const { [tab.chatId]: shown, ...others } = current
    const next = shown === id ? (own[at + 1] ?? own[at - 1])?.id : shown
    return {
      tabs: tabs.filter((one) => one !== tab),
      current: next ? { ...others, [tab.chatId]: next } : others,
    }
  })
}

/** Remembers a page that opened, to offer it in a new tab. */
export function rememberPage(url: string, title: string): void {
  if (!/^https?:/.test(url)) return
  useBrowserStore.setState(({ recent }) => ({
    recent: [
      { url, title },
      ...recent.filter((page) => page.url !== url),
    ].slice(0, MAX_RECENT),
  }))
}

export function forgetPage(url: string): void {
  useBrowserStore.setState(({ recent }) => ({
    recent: recent.filter((page) => page.url !== url),
  }))
}
