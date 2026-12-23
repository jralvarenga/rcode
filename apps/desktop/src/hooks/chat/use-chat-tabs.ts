import { useMatchRoute, useNavigate } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { type MouseEvent, useCallback, useEffect, useMemo, useRef } from "react"

import { startNewChat } from "@/lib/chat/drafts"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { useChatStore } from "@/lib/chat/store"
import { parseTab, subagentTab } from "@/lib/chat/subagents"
import {
  closeTabs,
  followTabs,
  isPullRequestTab,
  openTab,
  pruneTabs,
  takeClosedTab,
  useTabStore,
} from "@/lib/chat/tabs"
import { hasModifier } from "@/lib/platform"
import {
  pullRequestLink,
  pullRequestUrl,
  readInnerTab,
} from "@/lib/pull-requests/links"

/** The chat or pull request the page shows, which is the current tab, if any. */
export function useCurrentTab(): string | undefined {
  const matchRoute = useMatchRoute()
  const draftId = useChatStore((state) => state.draftId)
  if (matchRoute({ to: "/new" })) return draftId
  const pr = matchRoute({ to: "/pull-requests/$owner/$repo/$number" })
  if (pr) return pullRequestUrl(pr)
  const agent = matchRoute({ to: "/agents/$chatId/$agentId" })
  if (agent) return subagentTab(agent.chatId, agent.agentId)
  const match = matchRoute({ to: "/chats/$chatId" })
  return match ? match.chatId : undefined
}

/**
 * Whether a tab's chat still exists, as a draft, a saved chat or New chat's.
 * A subagent's tab lasts as long as its chat, and a pull request's until it's
 * closed.
 */
function tabExists(tab: string): boolean {
  if (isPullRequestTab(tab)) return readPullRequestUrl(tab) !== undefined
  const { chats, saved, drafts, draftId } = useChatStore.getState()
  const id = parseTab(tab).chatId
  return id === draftId || id in chats || id in saved || id in drafts
}

type TabActions = {
  current: string | undefined
  /** Shows a tab's chat or pull request. */
  goTo: (id: string) => Promise<void>
  /** Closes tabs. When the current one goes, its neighbor takes over. */
  close: (ids: readonly string[]) => Promise<void>
  /** Opens a chat or pull request in a tab after the current one, without showing it. */
  openInBackground: (id: string) => void
  /** Opens the last closed tab again. */
  reopen: () => void
  /**
   * Opens a subagent's work in a new tab after the current one. With ⌘
   * (Ctrl) held, it stays here.
   */
  openSubagent: (
    chatId: string,
    agentId: string,
    event?: { metaKey: boolean; ctrlKey: boolean }
  ) => void
  /**
   * For a link to a chat or pull request: ⌘-click (Ctrl-click) opens it in a
   * new tab and stays here; a plain click goes on to show it.
   */
  linkClick: (id: string) => (event: MouseEvent) => void
}

/** What can be done with the tabs, from anywhere. */
export function useTabActions(): TabActions {
  const navigate = useNavigate()
  const current = useCurrentTab()

  const goTo = useCallback(
    (id: string) => {
      const { chatId, agentId } = parseTab(id)
      if (isPullRequestTab(id)) {
        return navigate({
          ...pullRequestLink(id),
          search: ({ settings, usage }) => ({
            settings,
            usage,
            tab: readInnerTab(id),
          }),
        })
      }
      if (id === useChatStore.getState().draftId) {
        return navigate({ to: "/new", search: (search) => search })
      } else if (agentId !== undefined) {
        return navigate({
          to: "/agents/$chatId/$agentId",
          params: { chatId, agentId },
          search: (search) => search,
        })
      } else {
        return navigate({
          to: "/chats/$chatId",
          params: { chatId: id },
          search: (search) => search,
        })
      }
    },
    [navigate]
  )

  const close = useCallback(
    async (closing: readonly string[]) => {
      const { ids } = useTabStore.getState()
      const at = current === undefined ? -1 : ids.indexOf(current)
      const isOpen = (id: string) => !closing.includes(id)
      const next =
        ids.slice(at + 1).find(isOpen) ??
        ids.slice(0, at).reverse().find(isOpen)
      closeTabs(closing)
      if (current === undefined || !closing.includes(current)) return
      if (next) await goTo(next)
      else {
        startNewChat()
        await navigate({ to: "/", search: (search) => search })
      }
    },
    [current, goTo, navigate]
  )

  const openInBackground = useCallback(
    (id: string) => openTab(id, current),
    [current]
  )

  const reopen = useCallback(() => {
    const id = takeClosedTab(tabExists)
    if (!id) return
    openTab(id, current)
    void goTo(id)
  }, [current, goTo])

  const openSubagent = useCallback(
    (
      chatId: string,
      agentId: string,
      event?: { metaKey: boolean; ctrlKey: boolean }
    ) => {
      const id = subagentTab(chatId, agentId)
      openTab(id, current)
      if (!event || !hasModifier(event)) void goTo(id)
    },
    [current, goTo]
  )

  const linkClick = useCallback(
    (id: string) => (event: MouseEvent) => {
      if (!hasModifier(event) || event.button !== 0) return
      event.preventDefault()
      openInBackground(id)
    },
    [openInBackground]
  )

  return useMemo(
    () => ({
      current,
      goTo,
      close,
      openInBackground,
      reopen,
      openSubagent,
      linkClick,
    }),
    [current, goTo, close, openInBackground, reopen, openSubagent, linkClick]
  )
}

/** Whether an open dialog should get the keys instead. */
function hasDialog(): boolean {
  return (
    document.querySelector(
      '[role="dialog"]:not([hidden], [data-closed], [aria-hidden="true"]), [role="alertdialog"]:not([hidden], [data-closed])'
    ) !== null
  )
}

/**
 * Keeps the tabs in step with the page, drops the ones whose chat is gone, and
 * binds the browser's tab keys: ⌘W closes the current tab (the menu sends it
 * on macOS), ⌘⇧T opens the last closed one, ⌃Tab and ⌘⇧] go to the next one,
 * ⌃⇧Tab and ⌘⇧[ to the one before, and ⌘1 to ⌘9 pick one. Used once, by the
 * window.
 */
export function useChatTabs(): void {
  const actions = useTabActions()
  const { current } = actions
  const previous = useRef<string | undefined>(undefined)

  useEffect(() => {
    followTabs(previous.current, current)
    previous.current = current
  }, [current])

  // A chat deleted, archived elsewhere, or a draft that was emptied.
  useEffect(() => {
    const prune = () => {
      // Chats that couldn't be listed may still be there.
      const { isListed, historyError } = useChatStore.getState()
      if (isListed && !historyError) pruneTabs(tabExists)
    }
    prune()
    return useChatStore.subscribe(prune)
  }, [])

  const latest = useRef(actions)
  latest.current = actions

  useEffect(() => {
    function closeCurrent(): void {
      const { current: id, close } = latest.current
      if (id !== undefined && useTabStore.getState().ids.includes(id)) {
        void close([id])
      }
    }

    function step(by: number): void {
      const { ids } = useTabStore.getState()
      if (ids.length === 0) return
      const { current: id } = latest.current
      const at = id === undefined ? -1 : ids.indexOf(id)
      const next =
        at < 0
          ? by > 0
            ? 0
            : ids.length - 1
          : (at + by + ids.length) % ids.length
      const target = ids[next]
      if (target) void latest.current.goTo(target)
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat || hasDialog()) return
      const key = event.key.toLowerCase()
      if (event.ctrlKey && key === "tab") {
        event.preventDefault()
        step(event.shiftKey ? -1 : 1)
        return
      }
      if (!hasModifier(event) || event.altKey) return
      if (key === "w" && !event.shiftKey) {
        event.preventDefault()
        closeCurrent()
      } else if (key === "t" && event.shiftKey) {
        event.preventDefault()
        latest.current.reopen()
      } else if (
        event.shiftKey &&
        (event.code === "BracketRight" || event.code === "BracketLeft")
      ) {
        event.preventDefault()
        step(event.code === "BracketRight" ? 1 : -1)
      } else if (!event.shiftKey && /^[1-9]$/.test(event.key)) {
        const { ids } = useTabStore.getState()
        const target =
          event.key === "9" ? ids.at(-1) : ids[Number(event.key) - 1]
        if (!target) return
        event.preventDefault()
        void latest.current.goTo(target)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    // On macOS the menu owns ⌘W, so it tells the page instead.
    const stopListening = isTauri()
      ? listen("close-tab", () => {
          if (!hasDialog()) closeCurrent()
        })
      : undefined
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      void stopListening?.then((stop) => stop())
    }
  }, [])
}
