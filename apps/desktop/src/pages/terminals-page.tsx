import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"
import { Search, SquareTerminal } from "lucide-react"
import { type ReactNode, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { NewTerminalMenu } from "@/components/terminal/new-terminal-menu"
import { ServerCard } from "@/components/terminal/server-card"
import { TerminalSection } from "@/components/terminal/terminal-section"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { useTerminals } from "@/hooks/terminal/use-terminals"
import {
  countRunning,
  groupTerminals,
  listServers,
  searchTerminals,
} from "@/lib/terminal/describe"

/**
 * Every terminal open on this computer, in rcode and outside it: first the
 * servers that are up, then each terminal under the app it's open in. Each
 * one opens in a tab.
 */
export function TerminalsPage() {
  const { terminals, isPending, isError, refetch } = useTerminals("computer")
  const { open } = useTerminalActions()
  const [query, setQuery] = useState("")
  // What was read before shows at once; only a first read comes in.
  const [wasRead] = useState(!isPending)
  const found = searchTerminals(terminals, query)
  const servers = listServers(found)
  const isEmpty = terminals.length === 0

  if (!isTauri()) {
    return (
      <EmptyPage title="Terminals">
        Terminals are available in the desktop app.
      </EmptyPage>
    )
  }
  return (
    <main className="@container flex min-h-0 flex-1 flex-col">
      <header className="mx-auto flex h-16 w-full max-w-5xl shrink-0 items-center gap-3 px-6">
        <h1 className="px-1 text-lg font-medium">Terminals</h1>
        {!isEmpty && (
          <p className="shrink-0 text-sm whitespace-nowrap text-muted-foreground">
            <span className="font-mono text-foreground tabular-nums">
              {countRunning(terminals)}
            </span>{" "}
            running
          </p>
        )}
        <span className="flex-1" />
        {!isEmpty && (
          <InputGroup className="h-8 w-56 min-w-0 shrink border-transparent bg-muted/60 shadow-none dark:bg-muted/60">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Filter terminals"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter"
              value={query}
            />
          </InputGroup>
        )}
        <NewTerminalMenu
          onOpen={(scope, folder) => open(folder, undefined, scope)}
        />
      </header>
      {isEmpty && isPending ? (
        <PageSkeleton />
      ) : isEmpty && isError ? (
        <LoadFailed
          className="px-6 py-4"
          refetch={refetch}
          title="Couldn’t read the terminals"
        >
          The terminals on this computer aren’t available right now.
        </LoadFailed>
      ) : isEmpty ? (
        <EmptyPage title="No terminals open">
          Open one here, or in any terminal app, and it shows up with what it
          runs.
        </EmptyPage>
      ) : (
        <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-9 px-6 pt-3 pb-12">
            {servers.length > 0 && (
              <Appear isStill={wasRead} order={0}>
                <section aria-labelledby="terminal-servers">
                  <h2
                    className="mb-2.5 flex h-6 items-center gap-2 px-1 text-sm font-medium"
                    id="terminal-servers"
                  >
                    Servers
                    <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
                      {servers.length}
                    </span>
                  </h2>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
                    {servers.map(({ server, terminal }) => (
                      <ServerCard
                        key={`${terminal.id}:${server.port}`}
                        server={server}
                        terminal={terminal}
                      />
                    ))}
                  </ul>
                </section>
              </Appear>
            )}
            {groupTerminals(found).map((section, index) => (
              <Appear isStill={wasRead} key={section.key} order={index + 1}>
                <TerminalSection section={section} />
              </Appear>
            ))}
            {found.length === 0 && (
              <p className="px-1 text-sm text-muted-foreground">
                No terminal matches “{query.trim()}”.
              </p>
            )}
          </div>
        </div>
      )}
    </main>
  )
}

/** Brings a section in after the ones above it. */
function Appear({
  order,
  isStill,
  children,
}: {
  order: number
  isStill: boolean
  children: ReactNode
}) {
  return (
    <div
      className={
        isStill ? undefined : "animate-appear motion-reduce:animate-none"
      }
      style={{ ["--appear-delay" as string]: `${order * 40}ms` }}
    >
      {children}
    </div>
  )
}

function EmptyPage({ title, children }: { title: string; children: string }) {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SquareTerminal />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

/** The page's own shapes, while it's read the first time. */
function PageSkeleton() {
  return (
    <div
      aria-label="Reading the terminals"
      className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-6 pt-4"
      role="status"
    >
      <Skeleton className="mb-1 h-4 w-24" />
      {[0, 1, 2, 3].map((row) => (
        <Skeleton className="h-15 rounded-xl" key={row} />
      ))}
    </div>
  )
}
