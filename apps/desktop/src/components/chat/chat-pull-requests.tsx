import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { GitPullRequest, Plus, X } from "lucide-react"
import { useState } from "react"

import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import { openLinkDialog } from "@/lib/chat/link-dialog"
import { unlinkPullRequest } from "@/lib/chat/organize"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { pullRequestLink } from "@/lib/pull-requests/links"
import type { Conversation } from "@/models/chat"

interface Props {
  chat: Conversation
  triggerClassName: string
}

/** The pull requests a chat is about: opens them, and links more. */
export function ChatPullRequests({ chat, triggerClassName }: Props) {
  const { id, folder } = chat
  const { pullRequests, main } = useChatPullRequests(chat)
  const { linkClick } = useTabActions()
  const [isOpen, setOpen] = useState(false)
  const first = pullRequests[0]

  if (!first) {
    return (
      <Button
        className={cn(triggerClassName, "justify-self-start")}
        onClick={() => openLinkDialog({ id, folder })}
        size="sm"
        variant="ghost"
      >
        <GitPullRequest aria-hidden="true" className="size-3.5" />
        Link a pull request
      </Button>
    )
  }
  const number = main?.number ?? readPullRequestUrl(first.url)?.number
  const more = pullRequests.length - 1
  return (
    <Popover onOpenChange={setOpen} open={isOpen}>
      <PopoverTrigger
        render={
          <Button
            aria-label={`Pull request #${number}${more ? ` and ${more} more` : ""}`}
            className={cn(triggerClassName, "justify-self-start")}
            size="sm"
            title={main?.title}
            variant="ghost"
          />
        }
      >
        {main ? (
          <PullRequestIcon mergeable={main.mergeable} state={main.state} />
        ) : (
          <GitPullRequest aria-hidden="true" className="size-3.5" />
        )}
        <span className="font-mono tabular-nums">#{number}</span>
        {more > 0 && <span>+{more}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-1 p-1.5" side="top">
        <ul className="flex max-h-72 scroll-fade flex-col overflow-y-auto">
          {pullRequests.map(({ url, found }) => {
            const address = readPullRequestUrl(url)
            const name = `${address?.repository.split("/")[1]} #${address?.number}`
            return (
              <li
                className="group/linked flex items-center rounded-md transition-colors duration-100 focus-within:bg-muted hover:bg-muted motion-reduce:transition-none"
                key={url}
              >
                <Link
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  {...pullRequestLink(url)}
                  onClick={(event) => {
                    linkClick(address?.url ?? url)(event)
                    setOpen(false)
                  }}
                >
                  {found ? (
                    <PullRequestIcon
                      mergeable={found.mergeable}
                      state={found.state}
                    />
                  ) : (
                    <GitPullRequest
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-sm">
                      {found?.title ?? name}
                    </span>
                    {found && (
                      <span className="flex items-center gap-2 text-xs">
                        <span className="truncate font-mono text-muted-foreground">
                          {name}
                        </span>
                        <ConflictsBadge
                          mergeable={found.mergeable}
                          state={found.state}
                        />
                      </span>
                    )}
                  </span>
                </Link>
                <Button
                  aria-label={`Unlink ${name}`}
                  className="mr-1 text-muted-foreground opacity-0 group-focus-within/linked:opacity-100 group-hover/linked:opacity-100"
                  onClick={() => unlinkPullRequest(id, url)}
                  size="icon-xs"
                  title="Unlink from this chat"
                  variant="ghost"
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
        <Button
          className="w-full justify-start gap-2.5 px-2 font-normal text-muted-foreground"
          onClick={() => {
            setOpen(false)
            openLinkDialog({ id, folder })
          }}
          size="sm"
          variant="ghost"
        >
          <Plus aria-hidden="true" className="size-3.5" />
          Link a pull request
        </Button>
      </PopoverContent>
    </Popover>
  )
}
