import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { whileFocused } from "@/lib/on-screen"
import {
  newestOwn,
  ownTerminalsQuery,
  terminalsQuery,
} from "@/lib/terminal/queries"
import { useTerminalStore } from "@/lib/terminal/store"
import type { ListedTerminal } from "@/models/terminal"

/**
 * What each place reads, and how often while a window of rcode's has the
 * focus. Nothing polls while another app is in front, and everything on
 * screen is read again when rcode has the focus back.
 */
const PACES = {
  /** The Terminals page: every terminal on the computer. */
  computer: { reads: "all", every: 2000 },
  /** The sidebar's count of the ones that run something. */
  count: { reads: "all", every: 30_000 },
  /** What lists servers, like a new browser page: read when shown. */
  servers: { reads: "all", every: 60_000 },
  /** The drawer and rcode's own terminals: only their processes. */
  own: { reads: "own", every: 2000 },
  /** Only shows what the others read, like a tab's title. */
  none: { reads: "none", every: 0 },
} as const

export type TerminalsPace = keyof typeof PACES

/**
 * The terminals a place shows. rcode's own come from its tabs, so one shows
 * as soon as it's opened and goes as soon as it's closed, and the rest of
 * what is known about it follows, from the newest read.
 */
export function useTerminals(pace: TerminalsPace) {
  const { reads, every } = PACES[pace]
  const all = useQuery({
    ...terminalsQuery,
    enabled: terminalsQuery.enabled && reads === "all",
    refetchInterval: whileFocused(every),
  })
  const own = useQuery({
    ...ownTerminalsQuery,
    enabled: ownTerminalsQuery.enabled && reads === "own",
    refetchInterval: whileFocused(every),
  })
  const read = reads === "own" ? own : all
  const groups = useTerminalStore((state) => state.groups)
  const terminals = useMemo(() => {
    const listed = newestOwn(
      { data: all.data, dataUpdatedAt: all.dataUpdatedAt },
      { data: own.data, dataUpdatedAt: own.dataUpdatedAt }
    )
    const mine = groups.flatMap(({ scope, panes }) =>
      panes.map(
        ({ id, folder }) => listed.get(id) ?? justOpened(id, scope, folder)
      )
    )
    return [...mine, ...(all.data?.filter(({ kind }) => kind !== "own") ?? [])]
  }, [all.data, all.dataUpdatedAt, own.data, own.dataUpdatedAt, groups])
  return {
    terminals,
    isPending: read.isPending && reads !== "none",
    isError: read.isError,
    refetch: read.refetch,
  }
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
