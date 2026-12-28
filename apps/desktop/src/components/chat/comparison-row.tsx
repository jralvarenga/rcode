import { cn } from "@repo/ui/lib/utils"

import { AgentIcon } from "@/components/agent-icon"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useCompared } from "@/hooks/chat/use-compared"
import type { ComparedState } from "@/lib/chat/comparison"
import type { Comparison } from "@/models/chat"

interface Props {
  chatId: string
  comparison: Comparison
}

const stateNames: Record<ComparedState, string> = {
  working: "working",
  waiting: "needs your answer",
  done: "done",
  failed: "failed",
  stopped: "stopped",
}

/**
 * The models a chat's first prompt went to, each with how its chat stands,
 * above every one of those chats. A click switches to that chat.
 */
export function ComparisonRow({ chatId, comparison }: Props) {
  const rows = useCompared(comparison)
  const { goTo, linkClick } = useTabActions()
  // Alone, there is nothing left to compare it with.
  if (rows.length < 2) return null

  return (
    <nav
      aria-label="Models sent the same prompt"
      className="mx-auto flex w-full max-w-[688px] shrink-0 items-center gap-1 px-6 pt-2"
    >
      <span className="shrink-0 pr-1 text-xs text-muted-foreground">
        Sent to
      </span>
      <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto scroll-fade-x">
        {rows.map((row) => {
          const isCurrent = row.chatId === chatId
          return (
            <button
              aria-current={isCurrent ? "page" : undefined}
              aria-label={`${row.model}, ${stateNames[row.state]}${row.isArchived ? ", archived" : ""}`}
              className={cn(
                "flex h-7 shrink-0 cursor-default items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50",
                isCurrent && "bg-muted text-foreground shadow-xs",
                row.isArchived && "opacity-60"
              )}
              key={row.chatId}
              onClick={(event) => {
                if (isCurrent) return
                linkClick(row.chatId)(event)
                if (!event.defaultPrevented) void goTo(row.chatId)
              }}
              title={row.model}
              type="button"
            >
              <ChatActivity chat={row} />
              <AgentIcon agent={row.agent} />
              <span className="max-w-40 truncate">{row.model}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
