import { type Query, queryOptions } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import { type ListedTerminal, listedTerminalsSchema } from "@/models/terminal"

/** Every terminal on this computer: `ps` and `lsof` over every process. */
export const terminalsQuery = queryOptions({
  queryKey: ["terminals"],
  queryFn: () => callDesktop("list_terminals", {}, listedTerminalsSchema),
  enabled: isTauri(),
  meta: { errorTitle: "Couldn’t read the terminals" },
})

/**
 * Only rcode's own terminals, read from their processes alone, which costs a
 * fraction of reading the whole computer. Its key starts like the other's, so
 * refreshing one refreshes both.
 */
export const ownTerminalsQuery = queryOptions({
  queryKey: ["terminals", "own"],
  queryFn: () => callDesktop("list_own_terminals", {}, listedTerminalsSchema),
  enabled: isTauri(),
  meta: { errorTitle: "Couldn’t read the terminals" },
})

/** Every terminal on this computer, read now. */
export function fetchTerminals(): Promise<ListedTerminal[]> {
  return queryClient.fetchQuery({ ...terminalsQuery, staleTime: 0 })
}

/** rcode's own terminals, read now. */
export function fetchOwnTerminals(): Promise<ListedTerminal[]> {
  return queryClient.fetchQuery({ ...ownTerminalsQuery, staleTime: 0 })
}

type Read = Pick<Query<ListedTerminal[]>["state"], "data" | "dataUpdatedAt">

/**
 * rcode's own terminals from whichever read is newer, each one from the other
 * read when the newer one doesn't have it yet.
 */
export function newestOwn(all: Read, own: Read): Map<string, ListedTerminal> {
  const [older, newer] =
    own.dataUpdatedAt >= all.dataUpdatedAt ? [all, own] : [own, all]
  const found = new Map<string, ListedTerminal>()
  for (const read of [older, newer]) {
    for (const one of read.data ?? []) {
      if (one.kind === "own") found.set(one.id, one)
    }
  }
  return found
}

const NOTHING_READ: Read = { data: undefined, dataUpdatedAt: 0 }

function stateOf(queryKey: readonly string[]): Read {
  return queryClient.getQueryState<ListedTerminal[]>(queryKey) ?? NOTHING_READ
}

/** What was last read of a terminal. */
export function lastListed(id: string): ListedTerminal | undefined {
  const all = stateOf(terminalsQuery.queryKey)
  return (
    newestOwn(all, stateOf(ownTerminalsQuery.queryKey)).get(id) ??
    all.data?.find((one) => one.id === id)
  )
}

export function refreshTerminals(): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: terminalsQuery.queryKey })
}

/** A command needs a moment to start, and a server a bit more to listen. */
const LOOKS_MS = [250, 1200]
let looks: ReturnType<typeof setTimeout>[] = []

/** Looks again shortly, after something was run. */
export function refreshSoon(): void {
  for (const look of looks) clearTimeout(look)
  looks = LOOKS_MS.map((wait) =>
    setTimeout(() => void refreshTerminals(), wait)
  )
}
