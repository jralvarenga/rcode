import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import { Link } from "@tanstack/react-router"

import { AgentIcon } from "@/components/agent-icon"
import { formatMessageTime } from "@/lib/chat/message-time"
import { agentNames } from "@/lib/chat/options"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import type { ImportableSession } from "@/models/agents/session-import"

interface Props {
  session: ImportableSession
  isChosen: boolean
  isDisabled: boolean
  onToggle: () => void
}

/** A conversation to choose, or the chat it already is. */
export function SessionRow({ session, isChosen, isDisabled, onToggle }: Props) {
  const projects = useProjectStore((state) => state.projects)
  const { agent, folder, branch, updatedAt, chatId } = session
  const title = session.title ?? "Untitled"
  const details = [
    workplaceName(projects, folder),
    branch,
    updatedAt > 0 && formatMessageTime(updatedAt),
  ].filter(Boolean)

  return (
    <li className="flex min-h-14 items-center gap-3 py-2">
      <Checkbox
        aria-label={`Choose ${title}`}
        checked={isChosen || chatId !== null}
        disabled={isDisabled || chatId !== null}
        onCheckedChange={onToggle}
      />
      <span className="shrink-0" title={agentNames[agent]}>
        <AgentIcon agent={agent} />
        <span className="sr-only">{agentNames[agent]}</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate leading-6 font-medium">{title}</p>
        <p className="truncate text-muted-foreground" title={folder}>
          {details.join(" · ")}
        </p>
      </div>
      {chatId && (
        <Button
          render={<Link params={{ chatId }} to="/chats/$chatId" />}
          size="sm"
          variant="ghost"
        >
          Open
        </Button>
      )}
    </li>
  )
}
