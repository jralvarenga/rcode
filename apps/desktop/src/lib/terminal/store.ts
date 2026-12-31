import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"

import { focusComposer } from "@/lib/chat/composer-focus"
import { pruneTabs, readPageTab } from "@/lib/chat/tabs"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import { focusedTerminal, requestTerminalFocus } from "@/lib/terminal/focus"
import {
  addTerminal,
  currentGroup,
  findGroup,
  type Layout,
  reconcile,
  removeTerminal,
  type SplitDirection,
  selectTerminal,
  splitTerminal,
} from "@/lib/terminal/groups"
import { drawerHeight } from "@/lib/terminal/height"
import {
  fetchOwnTerminals,
  fetchTerminals,
  refreshTerminals,
} from "@/lib/terminal/queries"

/** The terminals of pages that aren't a chat or a project. */
export const APP_SCOPE = "app"

export function projectScope(projectId: string): string {
  return `/projects/${projectId}`
}

/** Whether a terminal is rcode's, by its id. Others have their process in it. */
export function isOwnTerminal(id: string): boolean {
  return !id.includes(":")
}

/** What new terminals run first, until they start. */
const firstCommands = new Map<string, string>()

/** Takes what a terminal that starts now runs first. */
export function takeFirstCommand(id: string): string | undefined {
  const command = firstCommands.get(id)
  firstCommands.delete(id)
  return command
}

type TerminalState = Layout & {
  /** The scopes whose drawer is open. */
  open: Record<string, boolean>
  height: number
  /** The terminal whose closing waits for an answer. */
  closing: string | undefined
  /** The terminal being searched. */
  finding: string | undefined
}

const LAYOUT_KEY = "rcode.terminals"
const HEIGHT_KEY = "rcode.terminalHeight"

const savedSchema = z.object({
  groups: z.array(
    z.object({
      id: z.string(),
      scope: z.string(),
      direction: z.enum(["row", "column"]),
      panes: z
        .array(
          z.object({
            id: z.string(),
            number: z.number(),
            folder: z.string().optional(),
          })
        )
        .min(1),
      activeId: z.string(),
    })
  ),
  current: z.record(z.string(), z.string()),
  open: z.record(z.string(), z.boolean()),
})

/**
 * Terminals end with rcode, so their tabs only outlive a reload of the page,
 * which is what session storage does.
 */
function readSaved(): z.infer<typeof savedSchema> {
  try {
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(LAYOUT_KEY) ?? "null"
    )
    return savedSchema.parse(saved)
  } catch {
    return { groups: [], current: {}, open: {} }
  }
}

function readHeight(): number {
  const height = Number(localStorage.getItem(HEIGHT_KEY))
  return height >= drawerHeight.min ? height : drawerHeight.default
}

export const useTerminalStore = create<TerminalState>(() => ({
  ...readSaved(),
  height: readHeight(),
  closing: undefined,
  finding: undefined,
}))

useTerminalStore.subscribe(({ groups, current, open, height }, previous) => {
  try {
    if (height !== previous.height) {
      localStorage.setItem(HEIGHT_KEY, String(height))
    }
    if (
      groups !== previous.groups ||
      current !== previous.current ||
      open !== previous.open
    ) {
      sessionStorage.setItem(
        LAYOUT_KEY,
        JSON.stringify({ groups, current, open })
      )
    }
  } catch {
    // Storage can be full or blocked; the tabs just aren't kept then.
  }
})

/** Changes the tabs. A drawer whose last terminal went closes. */
function change(next: (layout: Layout) => Layout): void {
  useTerminalStore.setState((state) => {
    const { groups, current } = next(state)
    if (groups === state.groups && current === state.current) return {}
    const isEmpty = (scope: string) =>
      state.open[scope] && !groups.some((group) => group.scope === scope)
    if (!Object.keys(state.open).some(isEmpty)) return { groups, current }
    const open = Object.fromEntries(
      Object.entries(state.open).filter(([scope]) => !isEmpty(scope))
    )
    return { groups, current, open }
  })
}

/** Finds the terminals that are still open after the page was reloaded. */
export async function restoreTerminals(): Promise<void> {
  if (!isTauri()) return
  const known = new Set(
    useTerminalStore
      .getState()
      .groups.flatMap(({ panes }) => panes.map(({ id }) => id))
  )
  const listed = await fetchTerminals()
  const open = listed.flatMap(({ kind, id, scope, folder }) =>
    kind === "own"
      ? [{ id, scope: scope ?? APP_SCOPE, folder: folder ?? undefined }]
      : []
  )
  change((layout) => reconcile(layout, known, open))
  // The tabs were kept, and what they showed may have ended since.
  const isOpen = new Set(listed.map(({ id }) => id))
  pruneTabs((tab) => {
    const page = readPageTab(tab)
    return page?.kind !== "terminal" || isOpen.has(page.terminalId)
  })
}

/**
 * Opens a terminal in a new tab and puts the cursor in it. `command` is typed
 * for the person once its shell is ready.
 */
export function openTerminal(
  scope: string,
  folder?: string,
  command?: string
): string {
  const id = crypto.randomUUID()
  if (command !== undefined) firstCommands.set(id, command)
  requestTerminalFocus(id)
  change((layout) => addTerminal(layout, { id, scope, folder }))
  return id
}

/** Lists a terminal another device opened, without moving anything here. */
export function adoptTerminal(
  id: string,
  scope: string,
  folder: string | undefined
): void {
  change((layout) => reconcile(layout, new Set(), [{ id, scope, folder }]))
}

/** Opens a terminal beside another one, in `folder`. */
export function splitFrom(
  id: string,
  direction: SplitDirection,
  folder?: string
): void {
  const next = crypto.randomUUID()
  change((layout) => splitTerminal(layout, id, { id: next, folder }, direction))
  if (findGroup(useTerminalStore.getState(), next)) requestTerminalFocus(next)
}

/** Shows a terminal in its drawer and puts the cursor in it. */
export function showTerminal(id: string): void {
  change((layout) => selectTerminal(layout, id))
  requestTerminalFocus(id)
}

/** Notes the pane the cursor is in. */
export function markActive(id: string): void {
  change((layout) => selectTerminal(layout, id))
}

/** Opens a scope's drawer, with a first terminal when it has none. */
export function openDrawer(scope: string, folder?: string): void {
  useTerminalStore.setState(({ open }) => ({
    open: { ...open, [scope]: true },
  }))
  const group = currentGroup(useTerminalStore.getState(), scope)
  if (group) requestTerminalFocus(group.activeId)
  else openTerminal(scope, folder)
}

/** Opens the drawer a terminal is in, for the page it belongs to. */
export function revealTerminal(id: string): void {
  const scope = findGroup(useTerminalStore.getState(), id)?.scope
  if (scope === undefined) return
  useTerminalStore.setState(({ open }) => ({
    open: { ...open, [scope]: true },
  }))
  showTerminal(id)
}

/** Hides a scope's drawer. Its terminals go on. */
export function hideDrawer(scope: string): void {
  useTerminalStore.setState(({ open }) => ({
    open: { ...open, [scope]: false },
  }))
}

export function setDrawerHeight(height: number): void {
  useTerminalStore.setState({ height })
}

/** Takes a terminal that ended out of its tab, and moves the cursor on. */
export function dropTerminal(id: string): void {
  const scope = findGroup(useTerminalStore.getState(), id)?.scope
  if (scope === undefined) return
  const hadFocus = focusedTerminal() === id
  change((layout) => removeTerminal(layout, id))
  const next = currentGroup(useTerminalStore.getState(), scope)
  if (hadFocus && next) requestTerminalFocus(next.activeId)
  else if (hadFocus) focusComposer()
  void refreshTerminals()
}

/** Closes a terminal and ends what runs in it. */
export function closeTerminal(id: string): void {
  dropTerminal(id)
  if (!isTauri()) return
  callDesktop("close_terminal", { id }, z.null())
    .catch((error: unknown) => showError(error, "Couldn’t close the terminal"))
    .finally(refreshTerminals)
}

/** Closes a terminal, asking first when something runs in it. */
export async function requestClose(id: string): Promise<void> {
  // The list can be a moment old, and this decides whether work is lost.
  const listed = await fetchOwnTerminals().catch(() => undefined)
  const terminal = listed?.find((one) => one.id === id)
  // Without an answer, something may run in it.
  if (!listed || terminal?.command) useTerminalStore.setState({ closing: id })
  else closeTerminal(id)
}

export function answerClose(isConfirmed: boolean): void {
  const { closing } = useTerminalStore.getState()
  useTerminalStore.setState({ closing: undefined })
  if (closing === undefined) return
  if (isConfirmed) closeTerminal(closing)
  else requestTerminalFocus(closing)
}

/** Starts searching a terminal, or goes back to what was being typed. */
export function findIn(id: string): void {
  useTerminalStore.setState({ finding: id })
  document
    .querySelector<HTMLInputElement>(
      `[data-terminal="${CSS.escape(id)}"] input`
    )
    ?.select()
}

export function stopFinding(id: string): void {
  useTerminalStore.setState({ finding: undefined })
  requestTerminalFocus(id)
}

/** Closes everything a chat that is deleted had open. */
export function closeScope(scope: string): void {
  const { groups } = useTerminalStore.getState()
  for (const group of groups) {
    if (group.scope !== scope) continue
    for (const { id } of group.panes) closeTerminal(id)
  }
}
