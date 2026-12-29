import { Button } from "@repo/ui/components/button"
import { Dialog, DialogContent, DialogTitle } from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { Link } from "@tanstack/react-router"
import { Plus, X } from "lucide-react"
import { useState } from "react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { usePullRequestChats } from "@/hooks/pull-requests/use-pull-request-chats"
import { linkPullRequest, unlinkPullRequest } from "@/lib/chat/organize"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { formatNumber } from "@/lib/pull-requests/hosts"
import type { ListedChat } from "@/models/chat"
import type { PullRequestDetail } from "@/models/pull-request"

/** What the list shows of the other chats. The search finds the rest. */
const SHOWN = 20

interface Props {
  pr: PullRequestDetail
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
}

/** The chats of a pull request: opens them, and links any other. */
export function LinkedChatsDialog({ pr, isOpen, onOpenChange }: Props) {
  const { linked, others } = usePullRequestChats(pr)
  const projects = useProjectStore((state) => state.projects)
  const [filter, setFilter] = useState("")
  const query = filter.trim().toLowerCase()
  const placeOf = ({ folder }: ListedChat) =>
    folder ? workplaceName(projects, folder) : "No project"
  const matches = (chat: ListedChat) =>
    `${chat.title} ${placeOf(chat)}`.toLowerCase().includes(query)
  const shownLinked = linked.filter(matches)
  const shownOthers = others.filter(matches).slice(0, SHOWN)

  return (
    <Dialog
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setFilter("")
      }}
      open={isOpen}
    >
      <DialogContent
        className="gap-2 p-3 motion-reduce:animate-none sm:max-w-md"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">
          Chats linked to {formatNumber(pr.host, pr.number)}
        </DialogTitle>
        <Input
          aria-label="Search chats"
          autoFocus
          className="h-8 shrink-0 text-sm"
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Search chats"
          value={filter}
        />
        <div className="max-h-80 scroll-fade overflow-y-auto">
          {shownLinked.length ? (
            <Group title="Linked">
              {shownLinked.map((chat) => (
                <li
                  className="group/linked flex items-center rounded-md transition-colors duration-100 focus-within:bg-muted hover:bg-muted motion-reduce:transition-none"
                  key={chat.id}
                >
                  <Link
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    params={{ chatId: chat.id }}
                    to="/chats/$chatId"
                  >
                    <ChatActivity chat={chat} />
                    <ChatName chat={chat} place={placeOf(chat)} />
                  </Link>
                  <Button
                    aria-label={`Unlink ${chat.title}`}
                    className="mr-1 text-muted-foreground opacity-0 group-focus-within/linked:opacity-100 group-hover/linked:opacity-100"
                    onClick={() => unlinkPullRequest(chat.id, pr.url)}
                    size="icon-xs"
                    title="Unlink this chat"
                    variant="ghost"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </Group>
          ) : null}
          {shownOthers.length ? (
            <Group title="Link a chat">
              {shownOthers.map((chat) => (
                <li key={chat.id}>
                  <Button
                    aria-label={`Link ${chat.title}`}
                    className="group/other h-auto w-full justify-start gap-2.5 border-0 px-2 py-1.5 font-normal"
                    onClick={() => linkPullRequest(chat.id, pr.url)}
                    variant="ghost"
                  >
                    <ChatActivity chat={chat} />
                    <ChatName chat={chat} place={placeOf(chat)} />
                    <Plus
                      aria-hidden="true"
                      className="mr-1 size-3.5 text-muted-foreground opacity-0 group-hover/other:opacity-100 group-focus-visible/other:opacity-100"
                    />
                  </Button>
                </li>
              ))}
            </Group>
          ) : null}
          {shownLinked.length || shownOthers.length ? null : (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              {query ? "No chat matches that." : "There are no chats yet."}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Group({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section>
      <h3 className="px-2 pt-2 pb-1 text-xs text-muted-foreground">{title}</h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  )
}

function ChatName({ chat, place }: { chat: ListedChat; place: string }) {
  return (
    <span className="min-w-0 flex-1 text-left">
      <span className="block truncate text-sm">{chat.title}</span>
      <span className="block truncate text-xs text-muted-foreground">
        {place}
      </span>
    </span>
  )
}
