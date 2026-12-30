import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { Search } from "lucide-react"
import { useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { ProviderNotes } from "@/components/settings/session-import/provider-notes"
import { SessionRow } from "@/components/settings/session-import/session-row"
import {
  useImportableSessions,
  useImportSessions,
} from "@/hooks/session-import/use-importable-sessions"
import { agentProviders } from "@/lib/agents/providers"
import { agentNames } from "@/lib/chat/options"
import { filterSessions, sessionKey } from "@/lib/session-import/search"

const ALL = "all"
const PAGE_SIZE = 50

/** The conversations the agents had outside of rcode, to go on with here. */
export function SessionImportPage() {
  const { sessions, providers } = useImportableSessions()
  const { mutate, isPending } = useImportSessions()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState(ALL)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())

  const agent = agentProviders.find(({ id }) => id === filter)?.id
  const matching = filterSessions(sessions, query, agent)
  const shown = matching.slice(0, limit)
  // Only what is on screen, so nobody imports what they didn't see.
  const free = shown.filter(({ chatId }) => !chatId).map(sessionKey)
  const isAll = free.length > 0 && free.every((key) => chosen.has(key))
  const picked = sessions.filter(
    (session) => !session.chatId && chosen.has(sessionKey(session))
  )
  const reading = providers.filter(({ isLoading }) => isLoading)

  function toggle(key: string): void {
    const next = new Set(chosen)
    if (!next.delete(key)) next.add(key)
    setChosen(next)
  }

  function toggleAll(): void {
    const next = new Set(chosen)
    for (const key of free) {
      if (isAll) next.delete(key)
      else next.add(key)
    }
    setChosen(next)
  }

  return (
    <div className="flex flex-col gap-4">
      {sessions.length > 0 && (
        <>
          <div className="flex gap-2">
            <InputGroup className="flex-1">
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search chats to import"
                autoComplete="off"
                onChange={({ target }) => {
                  setQuery(target.value)
                  setLimit(PAGE_SIZE)
                }}
                placeholder="Search by title, folder or branch"
                value={query}
              />
            </InputGroup>
            <Select
              onValueChange={(value) => {
                setFilter(String(value))
                setLimit(PAGE_SIZE)
              }}
              value={filter}
            >
              <SelectTrigger aria-label="Agent" className="w-44">
                <SelectValue>
                  {agent ? agentNames[agent] : "All agents"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All agents</SelectItem>
                {agentProviders.map(({ id }) => (
                  <SelectItem key={id} value={id}>
                    <AgentIcon agent={id} />
                    {agentNames[id]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-h-8 items-center gap-3">
            <Checkbox
              aria-label={isAll ? "Choose none" : "Choose all shown"}
              checked={isAll}
              disabled={!free.length || isPending}
              onCheckedChange={toggleAll}
            />
            <p className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
              {matching.length} {matching.length === 1 ? "chat" : "chats"}
            </p>
            <Button
              disabled={!picked.length || isPending}
              onClick={() =>
                mutate(picked, { onSettled: () => setChosen(new Set()) })
              }
              size="sm"
            >
              {isPending && <Spinner />}
              {picked.length ? `Import ${picked.length}` : "Import"}
            </Button>
          </div>
        </>
      )}
      {shown.length > 0 ? (
        <ul className="divide-y">
          {shown.map((session) => {
            const key = sessionKey(session)
            return (
              <SessionRow
                isChosen={chosen.has(key)}
                isDisabled={isPending}
                key={key}
                onToggle={() => toggle(key)}
                session={session}
              />
            )
          })}
        </ul>
      ) : reading.length ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
          {sessions.length
            ? "No chat matches."
            : "Your agents have no chats on this computer to import."}
        </p>
      )}
      {matching.length > limit && (
        <Button
          className="self-center"
          onClick={() => setLimit(limit + PAGE_SIZE)}
          size="sm"
          variant="outline"
        >
          Show more
        </Button>
      )}
      {reading.length > 0 && (
        <p
          className="flex items-center gap-2 text-muted-foreground"
          role="status"
        >
          <Spinner />
          Reading {reading.map(({ id }) => agentNames[id]).join(", ")}
        </p>
      )}
      <ProviderNotes providers={providers} />
    </div>
  )
}
