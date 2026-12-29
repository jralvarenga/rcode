import { Button } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"
import { CircleDot, Plus, X } from "lucide-react"

import { IssueStateIcon } from "@/components/issues/issue-state-icon"
import { TrackerIcon } from "@/components/issues/tracker-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useKnownIssue } from "@/hooks/issues/use-known-issue"
import { unlinkIssue } from "@/lib/chat/organize"
import { issueLink, readIssueUrl } from "@/lib/issues/links"
import { formatKey, shortIssueName } from "@/lib/issues/trackers"

interface Props {
  chatId: string
  /** The links of the issues it's about. */
  issues: readonly string[]
  /** Asks for one to link. Missing until the chat is sent. */
  onLink?: () => void
  onOpen: () => void
  rowClassName: string
}

/** The issues a chat is about, a row each: opens them, and links more. */
export function ChatIssues({
  chatId,
  issues,
  onLink,
  onOpen,
  rowClassName,
}: Props) {
  return (
    <>
      {issues.map((url) => (
        <IssueLink
          key={url}
          onOpen={onOpen}
          onUnlink={onLink && (() => unlinkIssue(chatId, url))}
          url={url}
        />
      ))}
      {onLink ? (
        <Button
          className={rowClassName}
          onClick={onLink}
          size="sm"
          variant="ghost"
        >
          {issues.length ? (
            <Plus aria-hidden="true" className="text-nav-issues" />
          ) : (
            <CircleDot aria-hidden="true" className="text-nav-issues" />
          )}{" "}
          {issues.length ? "Link another issue" : "Link an issue"}
        </Button>
      ) : null}
    </>
  )
}

interface IssueLinkProps {
  url: string
  onOpen: () => void
  onUnlink?: () => void
}

function IssueLink({ url, onOpen, onUnlink }: IssueLinkProps) {
  const { linkClick } = useTabActions()
  const known = useKnownIssue(url)
  const address = readIssueUrl(url)
  if (!address) return null
  const name = shortIssueName(url)
  return (
    <div className="group/linked flex min-w-0 items-center rounded-md focus-within:bg-accent hover:bg-accent">
      <Link
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        {...issueLink(url)}
        onClick={(event) => {
          linkClick(url)(event)
          onOpen()
        }}
        title={known?.title ?? name}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          {known ? (
            <IssueStateIcon state={known.state} />
          ) : (
            <TrackerIcon className="size-3.5" tracker={address.tracker} />
          )}
        </span>
        <span className="truncate">
          {known ? `${formatKey(known)} ${known.title}` : name}
        </span>
      </Link>
      {onUnlink ? (
        <Button
          aria-label={`Unlink ${name}`}
          className="mr-1 text-muted-foreground opacity-0 group-focus-within/linked:opacity-100 group-hover/linked:opacity-100"
          onClick={onUnlink}
          size="icon-xs"
          title="Unlink from this chat"
          variant="ghost"
        >
          <X aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  )
}
