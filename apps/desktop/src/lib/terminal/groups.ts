/** One terminal in a tab. */
export type Pane = {
  id: string
  /** Tells it from the others of its scope while nothing runs in it. */
  number: number
  /** Where it starts. Without one, it's the home folder. */
  folder?: string
}

/** A tab of the drawer: one terminal, or a few split side by side or stacked. */
export type Group = {
  id: string
  scope: string
  direction: SplitDirection
  panes: Pane[]
  /** The pane used last. */
  activeId: string
}

export type SplitDirection = "row" | "column"

/** What the drawers show, for every chat and page. */
export type Layout = {
  groups: Group[]
  /** The tab each scope shows. */
  current: Record<string, string>
}

export const MAX_PANES = 4

export function groupsOf(layout: Layout, scope: string): Group[] {
  return layout.groups.filter((group) => group.scope === scope)
}

/** The tab a scope shows, which is its last one when that is gone. */
export function currentGroup(layout: Layout, scope: string): Group | undefined {
  const groups = groupsOf(layout, scope)
  return groups.find(({ id }) => id === layout.current[scope]) ?? groups.at(-1)
}

export function findGroup(layout: Layout, id: string): Group | undefined {
  return layout.groups.find(({ panes }) => panes.some((one) => one.id === id))
}

/** The lowest number no terminal of the scope has. */
function nextNumber(layout: Layout, scope: string): number {
  const taken = new Set(
    groupsOf(layout, scope).flatMap(({ panes }) =>
      panes.map(({ number }) => number)
    )
  )
  let number = 1
  while (taken.has(number)) number += 1
  return number
}

/** Opens a terminal in a tab of its own, at the end. */
export function addTerminal(
  layout: Layout,
  { id, scope, folder }: { id: string; scope: string; folder?: string }
): Layout {
  if (findGroup(layout, id)) return layout
  const pane = { id, number: nextNumber(layout, scope), folder }
  const group: Group = {
    id: `group:${id}`,
    scope,
    direction: "row",
    panes: [pane],
    activeId: id,
  }
  return {
    groups: [...layout.groups, group],
    current: { ...layout.current, [scope]: group.id },
  }
}

/**
 * Opens a terminal next to another one, in its tab. A tab splits one way, so
 * splitting it the other way turns all of it. A full one stays as it is.
 */
export function splitTerminal(
  layout: Layout,
  from: string,
  { id, folder }: { id: string; folder?: string },
  direction: SplitDirection
): Layout {
  const group = findGroup(layout, from)
  if (!group || group.panes.length >= MAX_PANES) return layout
  const number = nextNumber(layout, group.scope)
  const at = group.panes.findIndex((pane) => pane.id === from) + 1
  const panes = group.panes.toSpliced(at, 0, { id, number, folder })
  return {
    groups: layout.groups.map((one) =>
      one === group ? { ...group, direction, panes, activeId: id } : one
    ),
    current: { ...layout.current, [group.scope]: group.id },
  }
}

/** Shows a terminal: its tab in its scope, and its pane in that tab. */
export function selectTerminal(layout: Layout, id: string): Layout {
  const group = findGroup(layout, id)
  if (!group) return layout
  const isShown = layout.current[group.scope] === group.id
  if (isShown && group.activeId === id) return layout
  return {
    groups: layout.groups.map((one) =>
      one === group ? { ...group, activeId: id } : one
    ),
    current: { ...layout.current, [group.scope]: group.id },
  }
}

/**
 * Takes a terminal out. The pane after it takes over, else the one before,
 * and the same goes for the tab when it was the last one there.
 */
export function removeTerminal(layout: Layout, id: string): Layout {
  const group = findGroup(layout, id)
  if (!group) return layout
  const at = group.panes.findIndex((pane) => pane.id === id)
  const panes = group.panes.toSpliced(at, 1)
  const next = panes[at] ?? panes[at - 1]
  if (next) {
    const activeId = group.activeId === id ? next.id : group.activeId
    return {
      ...layout,
      groups: layout.groups.map((one) =>
        one === group ? { ...group, panes, activeId } : one
      ),
    }
  }
  const siblings = groupsOf(layout, group.scope)
  const place = siblings.indexOf(group)
  const neighbor = siblings[place + 1] ?? siblings[place - 1]
  const { [group.scope]: shown, ...current } = layout.current
  const nextShown = shown === group.id ? neighbor?.id : shown
  return {
    groups: layout.groups.filter((one) => one !== group),
    current: nextShown ? { ...current, [group.scope]: nextShown } : current,
  }
}

/** The terminal `by` steps away in its scope, through every tab, around. */
export function stepFrom(
  layout: Layout,
  id: string,
  by: number
): string | undefined {
  const scope = findGroup(layout, id)?.scope
  if (scope === undefined) return undefined
  const ids = groupsOf(layout, scope).flatMap(({ panes }) =>
    panes.map((pane) => pane.id)
  )
  return ids[(ids.indexOf(id) + by + ids.length) % ids.length]
}

/**
 * Makes the tabs agree with the terminals that are really open. `known` are
 * the ones the tabs had before asking, so one opened meanwhile stays.
 */
export function reconcile(
  layout: Layout,
  known: ReadonlySet<string>,
  open: readonly { id: string; scope: string; folder?: string }[]
): Layout {
  const alive = new Set(open.map(({ id }) => id))
  let next = layout
  for (const id of known) if (!alive.has(id)) next = removeTerminal(next, id)
  for (const terminal of open) {
    const { current } = next
    const added = addTerminal(next, terminal)
    if (added !== next) {
      next = { ...added, current: { ...added.current, ...current } }
    }
  }
  return next
}
