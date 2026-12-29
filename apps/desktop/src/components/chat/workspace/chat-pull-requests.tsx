import { Button } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"
import { GitPullRequest, Plus, X } from "lucide-react"

import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import type { ChatPullRequest } from "@/hooks/chat/use-pull-request"
import { unlinkPullRequest } from "@/lib/chat/organize"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { formatNumber } from "@/lib/pull-requests/hosts"
import { pullRequestLink } from "@/lib/pull-requests/links"

interface Props {
  chatId: string
  pullRequests: ChatPullRequest[]
  /** Asks for one to link. Missing until the chat is sent. */
  onLink?: () => void
  onOpen: () => void
  rowClassName: string
}

/** The pull requests a chat is about, a row each: opens them, and links more. */
export function ChatPullRequests({
  chatId,
  pullRequests,
  onLink,
  onOpen,
  rowClassName,
}: Props) {
  const { linkClick } = useTabActions()
  return (
    <>
      {pullRequests.map(({ url, found }) => {
        const address = readPullRequestUrl(url)
        if (!address) return null
        return (
          <div
            className="group/linked flex min-w-0 items-center rounded-md focus-within:bg-accent hover:bg-accent"
            key={url}
          >
            <Link
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              {...pullRequestLink(url)}
              onClick={(event) => {
                linkClick(url)(event)
                onOpen()
              }}
              title={found?.title ?? address.repository}
            >
              {found ? (
                <PullRequestIcon
                  mergeable={found.mergeable}
                  state={found.state}
                />
              ) : (
                <GitPullRequest
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              )}
              <span className="truncate">
                {formatNumber(address.host, address.number)}{" "}
                {found?.title ?? address.repository}
              </span>
              {found && (
                <span className="ml-auto flex shrink-0 empty:hidden">
                  <ConflictsBadge
                    mergeable={found.mergeable}
                    state={found.state}
                  />
                </span>
              )}
            </Link>
            {onLink && (
              <Button
                aria-label={`Unlink ${formatNumber(address.host, address.number)}`}
                className="mr-1 text-muted-foreground opacity-0 group-focus-within/linked:opacity-100 group-hover/linked:opacity-100"
                onClick={() => unlinkPullRequest(chatId, url)}
                size="icon-xs"
                title="Unlink from this chat"
                variant="ghost"
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>
        )
      })}
      {onLink && (
        <Button
          className={rowClassName}
          onClick={onLink}
          size="sm"
          variant="ghost"
        >
          {pullRequests.length > 0 ? (
            <>
              <Plus aria-hidden="true" className="text-nav-prs" /> Link another
              pull request
            </>
          ) : (
            <>
              <GitPullRequest aria-hidden="true" className="text-nav-prs" />{" "}
              Link a pull request
            </>
          )}
        </Button>
      )}
    </>
  )
}
