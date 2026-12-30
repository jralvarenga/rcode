import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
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
  BookOpen,
  Check,
  Copy,
  Ellipsis,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Link2,
  MessageCircleQuestion,
  MessagesSquare,
  RefreshCw,
  ScanSearch,
  Wrench,
} from "lucide-react"
import { useEffect, useState } from "react"

import { LinkedChatsDialog } from "@/components/pull-requests/linked-chats-dialog"
import { useAskAgent } from "@/hooks/pull-requests/use-ask-agent"
import { usePullRequestChats } from "@/hooks/pull-requests/use-pull-request-chats"
import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import { useCopy } from "@/hooks/use-copy"
import { linkPullRequest, unlinkPullRequest } from "@/lib/chat/organize"
import { openLink } from "@/lib/external"
import {
  formatNumber,
  hostName,
  hostWords,
  openOnHost,
} from "@/lib/pull-requests/hosts"
import {
  changePullRequest,
  refreshPullRequest,
} from "@/lib/pull-requests/queries"
import { matchShortcut } from "@/lib/shortcuts/store"
import type {
  PullRequestChange,
  PullRequestDetail,
} from "@/models/pull-request"

interface Props {
  pr: PullRequestDetail
}

/** Everything else to do with a pull request, besides merging and reviewing. */
export function PullRequestMenu({ pr }: Props) {
  const { chat, ask, send, state } = useAskAgent(pr)
  const { term, short } = hostWords(pr.host)
  const { linked, others } = usePullRequestChats(pr)
  const [isLinking, setLinking] = useState(false)
  const [isCopied, copy] = useCopy()
  const [isDialogOpen, setDialogOpen] = useState(false)
  const refreshing = useMutation({
    mutationFn: () => refreshPullRequest(pr.url),
  })
  const change = useMutation({
    mutationFn: (next: PullRequestChange) => changePullRequest(pr.url, next),
    onSuccess: () => setDialogOpen(false),
    meta: { errorTitle: `The ${term} wasn’t changed` },
  })

  const isOpen = pr.state === "open" || pr.state === "draft"
  const isDraft = pr.state === "draft"
  const hasComments = pr.threads.some(({ resolved }) => !resolved)
  const hasFailures = pr.checks.some(({ status }) => status === "failed")
  const isBusy = refreshing.isPending || change.isPending
  const copyLinkKeys = useShortcutLabel("pullRequest.copyLink")
  const copyNumberKeys = useShortcutLabel("pullRequest.copyNumber")

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      const action = matchShortcut(event, [
        "pullRequest.copyLink",
        "pullRequest.copyNumber",
      ])
      if (!action) return
      // The description's editor and the fields keep their own shortcuts.
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("input, textarea, [contenteditable=true]")
      ) {
        return
      }
      event.preventDefault()
      copy(action === "pullRequest.copyLink" ? pr.url : String(pr.number))
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [copy, pr.url, pr.number])

  return (
    <>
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
          {isBusy ? (
            <Spinner />
          ) : isCopied ? (
            <Check aria-label="Copied" className="text-success" role="img" />
          ) : (
            <Ellipsis aria-hidden="true" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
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
            <Described
              note={
                chat
                  ? `Goes to “${chat.title}”.`
                  : `Starts a chat linked to this ${term}.`
              }
            >
              Ask a question
            </Described>
          </DropdownMenuItem>
          <DropdownMenuItem
            className="items-start"
            disabled={state !== "ready"}
            onSelect={() => void send("explain")}
          >
            <BookOpen className="mt-0.5" />
            <Described
              note={
                state === "noModel"
                  ? "Connect an agent in Settings first."
                  : "A walk through the diff and what to read closely."
              }
            >
              Explain this {short}
            </Described>
          </DropdownMenuItem>
          <DropdownMenuItem
            className="items-start"
            disabled={state !== "ready"}
            onSelect={() => void send("review")}
          >
            <ScanSearch className="mt-0.5" />
            <Described
              note={
                state === "noModel"
                  ? "Connect an agent in Settings first."
                  : "What could break, and what to change first."
              }
            >
              Review this {short}
            </Described>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!isOpen || !(hasComments || hasFailures)}
            onSelect={() => ask(hasComments ? "fixComments" : "fixChecks")}
          >
            <Wrench />
            Fix findings in a chat
          </DropdownMenuItem>
          {isOpen && pr.canEdit && pr.supports.drafts ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={change.isPending}
                onSelect={() => change.mutate({ kind: "draft", on: !isDraft })}
              >
                {isDraft ? <GitPullRequestArrow /> : <GitPullRequestDraft />}
                {isDraft ? "Ready for review" : "Convert to draft"}
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openLink(pr.url)}>
            <ArrowUpRight />
            {openOnHost(pr.host)}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(pr.url)}>
            <Link2 />
            Copy link
            {copyLinkKeys ? (
              <DropdownMenuShortcut>{copyLinkKeys}</DropdownMenuShortcut>
            ) : null}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(String(pr.number))}>
            <Copy />
            Copy {short} number
            {copyNumberKeys ? (
              <DropdownMenuShortcut>{copyNumberKeys}</DropdownMenuShortcut>
            ) : null}
          </DropdownMenuItem>
          {(
            pr.state === "closed"
              ? pr.canReopen && pr.supports.reopen
              : pr.state !== "merged" && pr.canClose
          ) ? (
            <>
              <DropdownMenuSeparator />
              {isOpen ? (
                <DropdownMenuItem
                  onSelect={() => setDialogOpen(true)}
                  variant="destructive"
                >
                  <GitPullRequestClosed />
                  Close {term}…
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  disabled={change.isPending}
                  onSelect={() => change.mutate({ kind: "close", on: false })}
                >
                  <GitPullRequestArrow />
                  Reopen {term}
                </DropdownMenuItem>
              )}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <LinkedChatsDialog
        isOpen={isLinking}
        linked={linked}
        name={formatNumber(pr.host, pr.number)}
        onLink={(chatId) => linkPullRequest(chatId, pr.url)}
        onOpenChange={setLinking}
        onUnlink={(chatId) => unlinkPullRequest(chatId, pr.url)}
        others={others}
      />

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !change.isPending) setDialogOpen(false)
        }}
        open={isDialogOpen}
      >
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Close {formatNumber(pr.host, pr.number)}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It closes on {hostName(pr.host)} without merging.
              {pr.supports.reopen ? " You can reopen it later." : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={change.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={change.isPending}
              onClick={(event) => {
                // It stays until the host answers.
                event.preventDefault()
                change.mutate({ kind: "close", on: true })
              }}
              variant="destructive"
            >
              {change.isPending ? <Spinner /> : null}
              Close {term}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function Described({
  note,
  children,
}: {
  note: string
  children: React.ReactNode
}) {
  return (
    <span className="min-w-0">
      <span className="block">{children}</span>
      <span className="block truncate text-xs text-muted-foreground">
        {note}
      </span>
    </span>
  )
}
