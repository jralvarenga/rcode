import { useMatchRoute } from "@tanstack/react-router"
import { useEffect, useRef } from "react"

import { hasDialog, useTabActions } from "@/hooks/chat/use-chat-tabs"
import { focusComposer } from "@/lib/chat/composer-focus"
import { openTab, terminalTab } from "@/lib/chat/tabs"
import { useOwnerWindow } from "@/lib/chat-windows/context"
import { activeDocument } from "@/lib/chat-windows/windows"
import type { ShortcutId } from "@/lib/shortcuts/registry"
import { matchesShortcut, matchShortcut } from "@/lib/shortcuts/store"
import { focusedTerminal, requestTerminalFocus } from "@/lib/terminal/focus"
import { findGroup, stepFrom } from "@/lib/terminal/groups"
import type { TerminalAction } from "@/lib/terminal/keys"
import { lastListed } from "@/lib/terminal/queries"
import {
  APP_SCOPE,
  findIn,
  hideDrawer,
  openDrawer,
  openTerminal,
  requestClose,
  showTerminal,
  splitFrom,
  useTerminalStore,
} from "@/lib/terminal/store"

/** Each terminal action's shortcut. */
const ACTIONS = {
  "terminal.splitRight": "splitRight",
  "terminal.splitDown": "splitDown",
  "terminal.new": "new",
  "terminal.close": "close",
  "terminal.previous": "previous",
  "terminal.next": "next",
  "terminal.find": "find",
  "terminal.clear": "clear",
} as const satisfies Partial<Record<ShortcutId, TerminalAction>>

const ACTION_IDS = Object.keys(ACTIONS) as (keyof typeof ACTIONS)[]

/** What keys pressed in a terminal do in rcode, if they aren't the shell's. */
export function terminalAction(
  event: KeyboardEvent
): TerminalAction | undefined {
  const id = matchShortcut(event, ACTION_IDS)
  return id && ACTIONS[id]
}

/** Whether the page is a terminal in a tab of its own. */
export function useIsTerminalTab(): boolean {
  return Boolean(useMatchRoute()({ to: "/terminals/$terminalId" }))
}

/** Shows or hides a scope's drawer, and moves the cursor with it. */
export function toggleDrawer(scope: string, folder: string | undefined): void {
  if (!useTerminalStore.getState().open[scope]) {
    openDrawer(scope, folder)
    return
  }
  const hadFocus = focusedTerminal() !== undefined
  hideDrawer(scope)
  if (!hadFocus) return
  // It stays for a moment while it closes, and shouldn't get more keys.
  const active = activeDocument().activeElement
  if (active instanceof HTMLElement) active.blur()
  focusComposer()
}

/**
 * Binds the terminal's shortcuts: showing it (⌘J, Ctrl+J by default)
 * everywhere, and its own keys while the cursor is in one: by default ⌘D and
 * ⌘⇧D split, ⌘N opens another, ⌘W closes, ⌘⇧[ and ⌘⇧] go through them, ⌘F
 * finds and ⌘K clears. They come first, before the terminal and the window's
 * keys with the same letters. Used once, by the window.
 */
export function useTerminalKeys(
  scope: string,
  folder: string | undefined
): void {
  const { goTo, close } = useTabActions()
  const isPage = useIsTerminalTab()
  // A chat window has keys of its own.
  const view = useOwnerWindow()
  const place = { scope, folder, isPage, goTo, close }
  const latest = useRef(place)
  latest.current = place

  useEffect(() => {
    /** From a terminal in a tab of its own, others open in theirs. */
    function show(id: string): void {
      showTerminal(id)
      const { isPage, goTo } = latest.current
      if (!isPage) return
      openTab(terminalTab(id))
      void goTo(terminalTab(id))
    }

    function toggle(): void {
      const { scope, folder, isPage } = latest.current
      if (!isPage) {
        toggleDrawer(scope, folder)
        return
      }
      const shown = view.document.querySelector<HTMLElement>("[data-terminal]")
      const id = shown?.dataset.terminal
      if (id) requestTerminalFocus(id)
      else show(openTerminal(APP_SCOPE))
    }

    function run(action: TerminalAction, id: string): void {
      const { isPage } = latest.current
      const group = findGroup(useTerminalStore.getState(), id)
      if (!group) return
      const pane = group.panes.find((one) => one.id === id)
      const here = lastListed(id)?.folder ?? pane?.folder
      switch (action) {
        case "splitRight":
        case "splitDown":
          // A tab shows one at a time.
          if (isPage) show(openTerminal(group.scope, here))
          else splitFrom(id, action === "splitRight" ? "row" : "column", here)
          break
        case "new":
          show(openTerminal(group.scope, isPage ? here : latest.current.folder))
          break
        case "close":
          // Its tab closes and it goes on, like any other tab.
          if (isPage) void latest.current.close([terminalTab(id)])
          else void requestClose(id)
          break
        case "previous":
        case "next": {
          const next = stepFrom(
            useTerminalStore.getState(),
            id,
            action === "next" ? 1 : -1
          )
          if (next) show(next)
          break
        }
        case "find":
          findIn(id)
          break
        case "clear":
          // Loaded already, since it's on the page.
          void import("@/lib/terminal/surface").then(({ getSurface }) =>
            getSurface(id)?.clear()
          )
      }
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || hasDialog()) return
      const isToggling = matchesShortcut(event, "terminal.toggle")
      const id = focusedTerminal()
      const action = id === undefined ? undefined : terminalAction(event)
      if (!isToggling && !action) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (isToggling) toggle()
      else if (action && id) run(action, id)
    }

    view.addEventListener("keydown", onKeyDown, { capture: true })
    return () =>
      view.removeEventListener("keydown", onKeyDown, { capture: true })
  }, [view])
}
