import { queryOptions } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import { type ListedTerminal, listedTerminalsSchema } from "@/models/terminal"

export const terminalsQuery = queryOptions({
  queryKey: ["terminals"],
  queryFn: () => callDesktop("list_terminals", {}, listedTerminalsSchema),
  enabled: isTauri(),
  meta: { errorTitle: "Couldn’t read the terminals" },
})

/** Every terminal on this computer, read now. */
export function fetchTerminals(): Promise<ListedTerminal[]> {
  return queryClient.fetchQuery({ ...terminalsQuery, staleTime: 0 })
}

/** What was last read of a terminal. */
export function lastListed(id: string): ListedTerminal | undefined {
  return queryClient
    .getQueryData(terminalsQuery.queryKey)
    ?.find((one) => one.id === id)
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
