import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { AnimatePresence } from "motion/react"
import { useEffect, useState } from "react"

import { HomeRow } from "@/components/home/home-motion"
import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatPullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import type { ActiveChat } from "@/hooks/home/use-active-chats"
import { useChatStore } from "@/lib/chat/store"
import { formatRelativeTime } from "@/lib/utils"

/** How many rows show before the rest are counted. */
const SHOWN = 6

interface Props {
  working: ActiveChat[]
  waiting: ActiveChat[]
}

/**
 * The chats to go back to: those waiting for an answer first, then those
 * whose agent works. A click opens the chat. Rows open and close their own
 * space as agents start and finish, and the empty line waits until the saved
 * chats are listed.
 */
export function HomeChatList({ working, waiting }: Props) {
  const { linkClick, keep } = useTabActions()
  const isListed = useChatStore((state) => state.isListed)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const chats = [...waiting, ...working]
  const hidden = chats.length - SHOWN
  const counts = [
    waiting.length > 0 && `${waiting.length} waiting`,
    working.length > 0 && `${working.length} working`,
  ].filter(Boolean)

  return (
    <HomeSection
      aside={
        counts.length > 0 && (
          <span className="tabular-nums">{counts.join(" · ")}</span>
        )
      }
      title="Agents"
    >
      <ul className="flex flex-col divide-y divide-border/60">
        <AnimatePresence initial={false}>
          {chats.length === 0 && (
            <HomeRow key="empty">
              <div
                aria-hidden={!isListed}
                className={cn(
                  "transition-opacity duration-300 ease-out motion-reduce:transition-none",
                  !isListed && "opacity-0"
                )}
              >
                <HomeEmpty>
                  No agent is working, and nothing needs you.
                </HomeEmpty>
              </div>
            </HomeRow>
          )}
          {chats.slice(0, SHOWN).map(({ chat, project }) => (
            <HomeRow key={chat.id}>
              <Link
                className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
                draggable={false}
                onClick={linkClick(chat.id)}
                onDoubleClick={() => keep(chat.id)}
                params={{ chatId: chat.id }}
                to="/chats/$chatId"
              >
                <ChatActivity chat={chat} />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {chat.title}
                </span>
                <ChatPullRequestIcon chat={chat} />
                <span className="hidden max-w-[45%] min-w-0 items-center gap-1.5 text-xs text-muted-foreground @[560px]:flex">
                  {project && (
                    <ProjectGlyph className="size-3" icon={project.icon} />
                  )}
                  <span className="truncate">
                    {chat.branch ? (
                      <span className="font-mono">{chat.branch}</span>
                    ) : (
                      (project?.name ?? "No project")
                    )}
                  </span>
                </span>
                <span className="w-8 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
                  {formatRelativeTime(chat.updatedAt, now)}
                </span>
              </Link>
            </HomeRow>
          ))}
        </AnimatePresence>
      </ul>
      {hidden > 0 && (
        <p className="pt-2 text-xs text-muted-foreground">
          {hidden} more in the sidebar
        </p>
      )}
    </HomeSection>
  )
}
