import { ServerChip } from "@/components/terminal/server-chip"
import type { ListedTerminal } from "@/models/terminal"

/** Past this many levels, deeper ones line up. */
const MAX_LEVELS = 8

/** What runs in a terminal and what each one started, with their servers. */
export function ProcessTree({
  processes,
  servers,
}: Pick<ListedTerminal, "processes" | "servers">) {
  return (
    <ul className="flex flex-col rounded-xl border bg-card py-1.5 dark:bg-card/60">
      {processes.map(({ pid, command, depth }) => (
        <li
          className="flex h-8 items-center gap-3 pr-3.5 pl-3.5 text-[13px]"
          key={pid}
        >
          <span className="flex h-full min-w-0 flex-1 items-center">
            {Array.from({ length: Math.min(depth, MAX_LEVELS) }, (_, level) => (
              <span
                aria-hidden="true"
                className="h-full w-4 shrink-0 border-l border-border first:ml-1"
                // biome-ignore lint/suspicious/noArrayIndexKey: each one is only its level
                key={level}
              />
            ))}
            <span className="truncate font-mono" title={command}>
              {command}
            </span>
          </span>
          {servers
            .filter((server) => server.pid === pid)
            .map((server) => (
              <ServerChip detail="port" key={server.port} server={server} />
            ))}
          <span className="w-12 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
            {pid}
          </span>
        </li>
      ))}
    </ul>
  )
}
