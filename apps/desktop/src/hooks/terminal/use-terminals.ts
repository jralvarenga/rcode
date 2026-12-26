import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { terminalsQuery } from "@/lib/terminal/queries"
import { useTerminalStore } from "@/lib/terminal/store"
import type { ListedTerminal } from "@/models/terminal"

/**
 * How often they are read: on screen, for the sidebar's count, or not at all
 * by what only shows what the others read, like a tab's title.
 */
const PACE_MS = { live: 2000, slow: 10_000, none: false } as const

/**
 * Every terminal on this computer. rcode's own come from its tabs, so one
 * shows as soon as it's opened and goes as soon as it's closed, and the rest
 * of what is known about it follows.
 */
export function useTerminals(pace: keyof typeof PACE_MS) {
  const { data, isPending, isError, refetch } = useQuery({
    ...terminalsQuery,
    refetchInterval: PACE_MS[pace],
    staleTime: pace === "none" ? Number.POSITIVE_INFINITY : 0,
  })
  const groups = useTerminalStore((state) => state.groups)
  const terminals = useMemo(() => {
    const listed = new Map(data?.map((one) => [one.id, one]))
    const own = groups.flatMap(({ scope, panes }) =>
      panes.map(
        ({ id, folder }) => listed.get(id) ?? justOpened(id, scope, folder)
      )
    )
    return [...own, ...(data?.filter(({ kind }) => kind !== "own") ?? [])]
  }, [data, groups])
  return { terminals, isPending, isError, refetch }
}

/** One that wasn't read yet. */
function justOpened(
  id: string,
  scope: string,
  folder: string | undefined
): ListedTerminal {
  return {
    id,
    kind: "own",
    pid: 0,
    scope,
    app: null,
    appPath: null,
    tty: null,
    shell: null,
    folder: folder ?? null,
    command: null,
    commandLine: null,
    startedAt: Date.now(),
    servers: [],
    processes: [],
    running: null,
    conversation: null,
    openAs: null,
    hostsApp: false,
  }
}
