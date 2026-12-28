import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { Layers } from "lucide-react"
import { useState } from "react"

import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { isSamePullRequest } from "@/lib/chat/pull-request-links"
import { formatNumber, pullRequestTerm } from "@/lib/pull-requests/hosts"
import type { StackPlace } from "@/lib/pull-requests/inbox"
import { pullRequestLink } from "@/lib/pull-requests/links"

interface Props {
  stack: StackPlace
  url: string
  compact?: boolean
}

/** Opens the related pull requests in base-first order. */
export function StackPopover({ stack, url, compact = false }: Props) {
  const [open, setOpen] = useState(false)
  const { linkClick, openInBackground } = useTabActions()

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        aria-label={`Pull request stack, ${stack.position} of ${stack.total}`}
        render={
          <Button
            className={cn(
              "pointer-events-auto relative z-10 h-6 gap-1 px-1.5 font-mono text-xs tabular-nums",
              compact && "text-nav-prs"
            )}
            size="xs"
            variant="ghost"
          />
        }
      >
        <Layers aria-hidden="true" />
        {compact ? (
          // Makes room for the row's quick actions.
          <span className="group-focus-within/chat-row:hidden group-hover/chat-row:hidden group-data-menu-open/chat-row:hidden">
            {stack.total}
          </span>
        ) : (
          `${stack.position}/${stack.total}`
        )}
      </PopoverTrigger>
      <PopoverContent
        align={compact ? "start" : "end"}
        // A chat row's status area, which it's drawn in, ignores the pointer.
        className="pointer-events-auto w-80 gap-2 p-2"
        // A right-click here would open the menu of the chat row it's in.
        onContextMenu={(event) => event.stopPropagation()}
        side={compact ? "right" : "bottom"}
        sideOffset={8}
      >
        <PopoverTitle className="flex items-center gap-2 px-2 py-1">
          <Layers aria-hidden="true" className="size-4 text-nav-prs" />
          Stack
          <span className="font-normal text-muted-foreground">
            {stack.total} {pullRequestTerm(stack.members[0]?.host)}s
          </span>
        </PopoverTitle>
        <ul className="grid gap-0.5">
          {stack.members.map((pr) => (
            <li className="min-w-0" key={pr.url}>
              <Link
                {...pullRequestLink(pr.url)}
                className={cn(
                  "flex items-center gap-2 rounded-md px-2 py-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60",
                  isSamePullRequest(pr.url, url) && "bg-muted/60"
                )}
                onAuxClick={(event) => {
                  if (event.button !== 1) return
                  event.preventDefault()
                  openInBackground(pr.url)
                  setOpen(false)
                }}
                onClick={(event) => {
                  linkClick(pr.url)(event)
                  setOpen(false)
                }}
                onMouseDown={(event) => {
                  if (event.button === 1) event.preventDefault()
                }}
                title={pr.title}
              >
                <PullRequestIcon mergeable={pr.mergeable} state={pr.state} />
                <span className="shrink-0 font-mono text-xs">
                  {formatNumber(pr.host, pr.number)}
                </span>
                <span className="min-w-0 truncate">{pr.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
