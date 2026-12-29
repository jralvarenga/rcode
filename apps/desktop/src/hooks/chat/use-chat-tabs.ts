import {
  useMatchRoute,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router"
import { listen } from "@tauri-apps/api/event"
import { type MouseEvent, useCallback, useEffect, useMemo, useRef } from "react"

import { closeLostTabs } from "@/lib/browser/engine"
import { findTab, useBrowserStore } from "@/lib/browser/store"
import { startNewChat } from "@/lib/chat/drafts"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { useChatStore } from "@/lib/chat/store"
import { parseTab, subagentTab } from "@/lib/chat/subagents"
import {
  browserTab,
  closeTabs,
  DEVICES_TAB,
  DOCS_TAB,
  followTabs,
  isIssueTab,
  isPullRequestTab,
  keepTab,
  openTab,
  planTab,
  projectTab,
  pruneTabs,
  readPageTab,
  runTab,
  takeClosedTab,
  terminalTab,
  useTabStore,
  workflowTab,
} from "@/lib/chat/tabs"
import { activeDocument } from "@/lib/chat-windows/windows"
import { issueLink, issueUrlOf } from "@/lib/issues/links"
import { hasModifier, isDesktopApp } from "@/lib/platform"
import {
  pullRequestLink,
  pullRequestUrl,
  pullRequestUrlOf,
  readInnerTab,
} from "@/lib/pull-requests/links"
import { goToTabIds, type ShortcutId } from "@/lib/shortcuts/registry"
import { matchShortcut } from "@/lib/shortcuts/store"
import { dropUnusedSides } from "@/lib/side-chats/store"
import { focusedTerminal } from "@/lib/terminal/focus"
import { findGroup } from "@/lib/terminal/groups"
import {
  isOwnTerminal,
  requestClose,
  useTerminalStore,
} from "@/lib/terminal/store"
import { getRun, getWorkflow, useWorkflowStore } from "@/lib/workflows/store"

/** The Knowledge page's map and project, so its tab opens it again. */
type DocsSearch = { map?: string; project?: string }
let docsSearch: DocsSearch = {}

/** What the page shows, which is the current tab, if any. */
export function useCurrentTab(): string | undefined {
  const matchRoute = useMatchRoute()
  const draftId = useChatStore((state) => state.draftId)
  if (matchRoute({ to: "/new" })) return draftId
  if (matchRoute({ to: "/devices" })) return DEVICES_TAB
  if (matchRoute({ to: "/docs" })) return DOCS_TAB
  const project = matchRoute({ to: "/projects/$projectId" })
  if (project) return projectTab(project.projectId)
  const terminal = matchRoute({ to: "/terminals/$terminalId" })
  if (terminal) return terminalTab(terminal.terminalId)
  const run = matchRoute({ to: "/workflows/runs/$runId" })
  if (run) return runTab(run.runId)
  const workflow = matchRoute({ to: "/workflows/$workflowId" })
  if (workflow) return workflowTab(workflow.workflowId)
  const browser = matchRoute({ to: "/browser/$tabId" })
  if (browser) return browserTab(browser.tabId)
  const plan = matchRoute({ to: "/plans/$chatId/$planId" })
  if (plan) return planTab(plan.chatId, plan.planId)
  const pr = matchRoute({ to: "/pull-requests/$owner/$repo/$number" })
  if (pr) return pullRequestUrl(pr)
  const elsewhere = matchRoute({ to: "/pull-requests/$" })
  if (elsewhere) return pullRequestUrlOf(elsewhere._splat)
  const issue = matchRoute({ to: "/issues/$" })
  // The list is an address without a link.
  if (issue) return issueUrlOf(issue._splat)
  const agent = matchRoute({ to: "/agents/$chatId/$agentId" })
  if (agent) return subagentTab(agent.chatId, agent.agentId)
  const match = matchRoute({ to: "/chats/$chatId" })
  return match ? match.chatId : undefined
}

/**
 * Whether a tab's chat still exists, as a draft, a saved chat or New chat's.
 * A subagent's tab lasts as long as its chat, and a pull request's or an
 * issue's until it's closed.
 */
function tabExists(tab: string): boolean {
  const page = readPageTab(tab)
  if (page?.kind === "terminal" && isOwnTerminal(page.terminalId)) {
    return findGroup(useTerminalStore.getState(), page.terminalId) !== undefined
  }
  if (page?.kind === "workflow" || page?.kind === "run") {
    // Until they're read, or when they can't be, they may still be there.
    if (!useWorkflowStore.getState().isLoaded) return true
    return page.kind === "run"
      ? getRun(page.runId) !== undefined
      : getWorkflow(page.workflowId) !== undefined
  }
  if (page?.kind === "browser") return findTab(page.tabId) !== undefined
  // The other pages say themselves when what they show is gone.
  if (page && page.kind !== "plan") return true
  if (isPullRequestTab(tab)) return readPullRequestUrl(tab) !== undefined
  if (isIssueTab(tab)) return true
  return chatExists(page?.chatId ?? parseTab(tab).chatId)
}

function chatExists(id: string): boolean {
  const { chats, saved, drafts, draftId } = useChatStore.getState()
  return id === draftId || id in chats || id in saved || id in drafts
}

type Modifiers = { metaKey: boolean; ctrlKey: boolean }

type TabActions = {
  current: string | undefined
  /** Shows a tab's chat, pull request or page. */
  goTo: (id: string) => Promise<void>
  /**
   * Keeps a tab, so the next plain click doesn't replace it, like a
   * double-click in VS Code. One that isn't open yet, because the click
   * before is still on its way, opens as a kept tab.
   */
  keep: (id: string) => void
  /** Closes tabs. When the current one goes, its neighbor takes over. */
  close: (ids: readonly string[]) => Promise<void>
  /** Opens a chat or pull request in a tab after the current one, without showing it. */
  openInBackground: (id: string) => void
  /**
   * Shows a chat that came from another one, such as a side chat or a task,
   * in a new tab to keep after the current one, so it never takes the place of
   * what was open. With ⌘ (Ctrl) held, it stays here.
   */
  openInTab: (id: string, event?: Modifiers) => void
  /** Opens the last closed tab again. */
  reopen: () => void
  /**
   * Shows a subagent's work in a new tab, like `openInTab`.
   */
  openSubagent: (chatId: string, agentId: string, event?: Modifiers) => void
  /**
   * For a link to a tab: ⌘-click (Ctrl-click) opens it in a tab to keep and
   * stays here; a plain click goes on to show it in the preview tab.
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
      const page = readPageTab(id)
      if (page?.kind === "devices") {
        return navigate({
          to: "/devices",
          search: ({ settings, usage }) => ({ settings, usage }),
        })
      }
      if (page?.kind === "docs") {
        return navigate({
          to: "/docs",
          search: ({ settings, usage }) => ({ settings, usage, ...docsSearch }),
        })
      }
      if (page?.kind === "project") {
        return navigate({
          to: "/projects/$projectId",
          params: { projectId: page.projectId },
          search: ({ settings, usage }) => ({ settings, usage }),
        })
      }
      if (page?.kind === "terminal") {
        return navigate({
          to: "/terminals/$terminalId",
          params: { terminalId: page.terminalId },
          search: ({ settings, usage }) => ({ settings, usage }),
        })
      }
      if (page?.kind === "workflow") {
        return navigate({
          to: "/workflows/$workflowId",
          params: { workflowId: page.workflowId },
          search: ({ settings, usage }) => ({ settings, usage }),
        })
      }
      if (page?.kind === "run") {
        return navigate({
          to: "/workflows/runs/$runId",
          params: { runId: page.runId },
          search: ({ settings, usage }) => ({ settings, usage }),
        })
      }
      if (page?.kind === "browser") {
        return navigate({
          to: "/browser/$tabId",
          params: { tabId: page.tabId },
          search: ({ settings, usage }) => ({ settings, usage }),
        })
      }
      if (page?.kind === "plan") {
        return navigate({
          to: "/plans/$chatId/$planId",
          params: { chatId: page.chatId, planId: page.planId },
          search: ({ settings, usage }) => ({ settings, usage }),
        })
      }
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
      if (isIssueTab(id)) {
        return navigate({
          ...issueLink(id),
          search: ({ settings, usage }) => ({ settings, usage }),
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
      if (current !== undefined && closing.includes(current)) {
        if (next) await goTo(next)
        else {
          startNewChat()
          await navigate({ to: "/", search: (search) => search })
        }
      }
      // After leaving, so the page never shows one that is gone.
      dropUnusedSides(closing)
    },
    [current, goTo, navigate]
  )

  const keep = useCallback(
    (id: string) => {
      if (useTabStore.getState().ids.includes(id)) keepTab(id)
      else openTab(id, current)
    },
    [current]
  )

  const openInBackground = useCallback(
    (id: string) => openTab(id, current),
    [current]
  )

  const openInTab = useCallback(
    (id: string, event?: Modifiers) => {
      keep(id)
      if (!event || !hasModifier(event)) void goTo(id)
    },
    [goTo, keep]
  )

  const reopen = useCallback(() => {
    const id = takeClosedTab(tabExists)
    if (!id) return
    openTab(id, current)
    void goTo(id)
  }, [current, goTo])

  const openSubagent = useCallback(
    (chatId: string, agentId: string, event?: Modifiers) =>
      openInTab(subagentTab(chatId, agentId), event),
    [openInTab]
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
      keep,
      close,
      openInBackground,
      openInTab,
      reopen,
      openSubagent,
      linkClick,
    }),
    [
      current,
      goTo,
      keep,
      close,
      openInBackground,
      openInTab,
      reopen,
      openSubagent,
      linkClick,
    ]
  )
}

/** The shortcuts of the tabs that the page runs itself. */
const TAB_SHORTCUTS = [
  "tabs.next",
  "tabs.previous",
  "tabs.close",
  "tabs.reopen",
  ...goToTabIds,
  "tabs.goLast",
] as const satisfies readonly ShortcutId[]

/** Whether an open dialog should get the keys instead. */
export function hasDialog(): boolean {
  return (
    activeDocument().querySelector(
      '[role="dialog"]:not([hidden], [data-closed], [aria-hidden="true"]), [role="alertdialog"]:not([hidden], [data-closed])'
    ) !== null
  )
}

/**
 * Keeps the tabs in step with the page, drops the ones whose chat is gone, and
 * binds the tab shortcuts, a browser's by default: ⌘W closes the current tab,
 * ⌘⇧T opens the last closed one (the menu sends both on macOS), ⌃Tab, ⌘⇧],
 * ⌘⌥→ and ⌃PageDown go to the next one, ⌃⇧Tab, ⌘⇧[, ⌘⌥← and ⌃PageUp to the
 * one before, and ⌘1 to ⌘8 pick one, ⌘9 the last. ⌘T is New chat's. Used
 * once, by the window.
 */
export function useChatTabs(): void {
  const actions = useTabActions()
  const { current } = actions
  const previous = useRef<string | undefined>(undefined)
  const search = useRouterState({
    select: ({ location }) =>
      location.pathname === "/docs"
        ? (location.search as DocsSearch)
        : undefined,
  })

  useEffect(() => {
    followTabs(previous.current, current)
    previous.current = current
  }, [current])

  useEffect(() => {
    if (search) docsSearch = { map: search.map, project: search.project }
  }, [search])

  const latest = useRef(actions)
  latest.current = actions

  // A chat deleted, archived elsewhere, or a draft that was emptied, and runs
  // that newer ones took the place of.
  useEffect(() => {
    const isRead = (id: string) => {
      const kind = readPageTab(id)?.kind
      // Its page says that it's gone, so it isn't taken from who reads it.
      return (
        id === latest.current.current && (kind === "run" || kind === "workflow")
      )
    }
    let isFirst = true
    const prune = () => {
      // Chats that couldn't be listed may still be there.
      const { isListed, historyError } = useChatStore.getState()
      if (!isListed || historyError) return
      // Before their tabs, since those go with the pages.
      if (isFirst) closeLostTabs(chatExists)
      isFirst = false
      pruneTabs((id) => tabExists(id) || isRead(id))
    }
    prune()
    const stops = [
      useChatStore.subscribe(prune),
      useWorkflowStore.subscribe((state, before) => {
        if (state.runs !== before.runs || state.isLoaded !== before.isLoaded) {
          prune()
        }
      }),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [])

  // A terminal that ended, or was closed anywhere, takes its tab with it.
  useEffect(
    () =>
      useTerminalStore.subscribe((state, before) => {
        if (state.groups === before.groups) return
        const ended = before.groups
          .flatMap(({ panes }) => panes)
          .filter(({ id }) => !findGroup(state, id))
          .map(({ id }) => terminalTab(id))
        const { ids } = useTabStore.getState()
        const closing = ended.filter((id) => ids.includes(id))
        if (closing.length > 0) void latest.current.close(closing)
      }),
    []
  )

  // A deleted workflow takes its tab and those of its runs with it.
  useEffect(
    () =>
      useWorkflowStore.subscribe((state, before) => {
        if (state.workflows === before.workflows) return
        const gone = before.workflows
          .map(({ id }) => id)
          .filter((id) => !state.workflows.some((one) => one.id === id))
        if (gone.length === 0) return
        const tabs = [
          ...gone.map(workflowTab),
          ...before.runs
            .filter(({ workflowId }) => gone.includes(workflowId))
            .map(({ id }) => runTab(id)),
        ]
        const { ids } = useTabStore.getState()
        const closing = tabs.filter((id) => ids.includes(id))
        if (closing.length > 0) void latest.current.close(closing)
      }),
    []
  )

  // So does a page of the browser. Closing only its tab here leaves it open.
  useEffect(
    () =>
      useBrowserStore.subscribe((state, before) => {
        if (state.tabs.length >= before.tabs.length) return
        const { ids } = useTabStore.getState()
        const closing = before.tabs
          .filter(({ id }) => !state.tabs.some((tab) => tab.id === id))
          .map(({ id }) => browserTab(id))
          .filter((id) => ids.includes(id))
        if (closing.length > 0) void latest.current.close(closing)
      }),
    []
  )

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
      const action = matchShortcut(event, TAB_SHORTCUTS)
      if (!action) return
      if (action === "tabs.next" || action === "tabs.previous") {
        event.preventDefault()
        step(action === "tabs.next" ? 1 : -1)
      } else if (action === "tabs.close") {
        event.preventDefault()
        closeCurrent()
      } else if (action === "tabs.reopen") {
        event.preventDefault()
        latest.current.reopen()
      } else {
        const { ids } = useTabStore.getState()
        const target =
          action === "tabs.goLast"
            ? ids.at(-1)
            : ids[Number(action.slice("tabs.go".length)) - 1]
        if (!target) return
        event.preventDefault()
        void latest.current.goTo(target)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    // On macOS the menu owns ⌘W, so it tells the page instead.
    const stopListening = isDesktopApp
      ? [
          listen("close-tab", () => {
            if (hasDialog()) return
            const terminal = focusedTerminal()
            // In a tab of its own, the tab closes and it goes on.
            const isTab =
              terminal && latest.current.current === terminalTab(terminal)
            if (terminal && !isTab) void requestClose(terminal)
            else closeCurrent()
          }),
          listen("reopen-tab", () => {
            if (!hasDialog()) latest.current.reopen()
          }),
        ]
      : []
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      for (const stop of stopListening) void stop.then((unlisten) => unlisten())
    }
  }, [])
}
