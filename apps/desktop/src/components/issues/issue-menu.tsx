import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import {
  ArrowUpRight,
  Check,
  CircleCheck,
  CircleDot,
  Copy,
  Ellipsis,
  Link2,
  MessageCircleQuestion,
  MessagesSquare,
  RefreshCw,
} from "lucide-react"
import { useEffect, useState } from "react"

import { LinkedChatsDialog } from "@/components/pull-requests/linked-chats-dialog"
import { useAskAboutIssue } from "@/hooks/issues/use-ask-about-issue"
import { useIssueChats } from "@/hooks/issues/use-issue-chats"
import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import { useCopy } from "@/hooks/use-copy"
import { linkIssue, unlinkIssue } from "@/lib/chat/organize"
import { openLink } from "@/lib/external"
import { changeIssue, refreshIssue } from "@/lib/issues/queries"
import { formatKey, trackerWords } from "@/lib/issues/trackers"
import { matchShortcut } from "@/lib/shortcuts/store"
import type { IssueDetail } from "@/models/issue"

interface Props {
  issue: IssueDetail
}

/** What to do with an issue: work on it with an agent, and everything else. */
export function IssueMenu({ issue }: Props) {
  const { url, tracker, state, states, permissions } = issue
  const { name, term } = trackerWords(tracker)
  const { chat, ask, openChat } = useAskAboutIssue(issue)
  const { linked, others } = useIssueChats(url)
  const [isLinking, setLinking] = useState(false)
  const [isCopied, copy] = useCopy()
  const refreshing = useMutation({ mutationFn: () => refreshIssue(url) })
  const move = useMutation({
    mutationFn: (next: string) =>
      changeIssue(url, { kind: "state", name: next }),
    meta: { errorTitle: `The ${term} wasn’t changed` },
  })
  const isOpen = state.category === "open"
  const other = states.find(({ category }) => category !== state.category)
  const key = formatKey(issue)
  const copyLinkKeys = useShortcutLabel("pullRequest.copyLink")
  const copyKeyKeys = useShortcutLabel("pullRequest.copyNumber")

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      const action = matchShortcut(event, [
        "pullRequest.copyLink",
        "pullRequest.copyNumber",
      ])
      if (!action) return
      // The editors and the fields keep their own shortcuts.
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("input, textarea, [contenteditable=true]")
      ) {
        return
      }
      event.preventDefault()
      copy(action === "pullRequest.copyLink" ? url : issue.key)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [copy, url, issue.key])

  return (
    <>
      {chat ? (
        <Button onClick={() => openChat(chat.id)} size="sm" variant="outline">
          Open chat
        </Button>
      ) : (
        <Button
          onClick={() => ask("work")}
          size="sm"
          title="Writes the request in a new chat, for you to send"
        >
          Start work
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label="More options"
              size="icon-sm"
              title="More options"
              variant="ghost"
            />
          }
        >
          {refreshing.isPending || move.isPending ? (
            <Spinner />
          ) : isCopied ? (
            <Check aria-label="Copied" className="text-success" role="img" />
          ) : (
            <Ellipsis aria-hidden="true" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuItem onSelect={() => setLinking(true)}>
            <MessagesSquare />
            {linked.length ? "Linked chats" : "Link to a chat"}
            {linked.length ? (
              <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
                {linked.length}
              </span>
            ) : null}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={refreshing.isPending}
            onSelect={() => refreshing.mutate()}
          >
            <RefreshCw />
            Refresh
          </DropdownMenuItem>
          <DropdownMenuItem
            className="items-start"
            onSelect={() => ask("question")}
          >
            <MessageCircleQuestion className="mt-0.5" />
            <span className="min-w-0">
              <span className="block">Ask a question</span>
              <span className="block truncate text-xs text-muted-foreground">
                {chat
                  ? `Goes to “${chat.title}”.`
                  : `Starts a chat linked to this ${term}.`}
              </span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openLink(url)}>
            <ArrowUpRight />
            Open on {name}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(url)}>
            <Link2 />
            Copy link
            {copyLinkKeys ? (
              <DropdownMenuShortcut>{copyLinkKeys}</DropdownMenuShortcut>
            ) : null}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(issue.key)}>
            <Copy />
            Copy {key}
            {copyKeyKeys ? (
              <DropdownMenuShortcut>{copyKeyKeys}</DropdownMenuShortcut>
            ) : null}
          </DropdownMenuItem>
          {permissions.state && other ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={move.isPending}
                onSelect={() => move.mutate(other.name)}
              >
                {isOpen ? <CircleCheck /> : <CircleDot />}
                {isOpen ? "Close" : "Reopen"} {term}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <LinkedChatsDialog
        isOpen={isLinking}
        linked={linked}
        name={key}
        onLink={(chatId) => linkIssue(chatId, url)}
        onOpenChange={setLinking}
        onUnlink={(chatId) => unlinkIssue(chatId, url)}
        others={others}
      />
    </>
  )
}
