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
import { useEffect, useRef, useState } from "react"

import { LinkedChatsDialog } from "@/components/pull-requests/linked-chats-dialog"
import { useAskAgent } from "@/hooks/pull-requests/use-ask-agent"
import { usePullRequestChats } from "@/hooks/pull-requests/use-pull-request-chats"
import { openExternal } from "@/lib/external"
import {
  changePullRequest,
  refreshPullRequest,
} from "@/lib/pull-requests/queries"
import type {
  PullRequestChange,
  PullRequestDetail,
} from "@/models/pull-request"

const COPIED_MS = 1500

interface Props {
  pr: PullRequestDetail
}

/** Everything else to do with a pull request, besides merging and reviewing. */
export function PullRequestMenu({ pr }: Props) {
  const { chat, ask, send, state } = useAskAgent(pr)
  const { linked } = usePullRequestChats(pr)
  const [isLinking, setLinking] = useState(false)
  const [isCopied, copy] = useCopy()
  // What the dialog says stays while it animates out.
  const [dialog, setDialog] = useState<"close" | "failed">("close")
  const [isDialogOpen, setDialogOpen] = useState(false)
  const refreshing = useMutation({
    mutationFn: () => refreshPullRequest(pr.url),
  })
  const change = useMutation({
    mutationFn: (next: PullRequestChange) => changePullRequest(pr.url, next),
    onSuccess: () => setDialogOpen(false),
    onError: () => setDialogOpen(true),
  })

  const isOpen = pr.state === "open" || pr.state === "draft"
  const isDraft = pr.state === "draft"
  const hasComments = pr.threads.some(({ resolved }) => !resolved)
  const hasFailures = pr.checks.some(({ status }) => status === "failed")
  const isBusy = refreshing.isPending || change.isPending

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (!event.shiftKey || !(event.metaKey || event.ctrlKey)) return
      // The description's editor and the fields keep their own shortcuts.
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("input, textarea, [contenteditable=true]")
      ) {
        return
      }
      const key = event.key.toLowerCase()
      if (key !== "c" && key !== "k") return
      event.preventDefault()
      copy(key === "c" ? pr.url : String(pr.number))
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
                  : "Starts a chat linked to this pull request."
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
              Explain this PR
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
              Review this PR
            </Described>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!isOpen || !(hasComments || hasFailures)}
            onSelect={() => ask(hasComments ? "fixComments" : "fixChecks")}
          >
            <Wrench />
            Fix findings in a chat
          </DropdownMenuItem>
          {isOpen && pr.canEdit ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={change.isPending}
                onSelect={() => {
                  setDialog("failed")
                  change.mutate({ kind: "draft", on: !isDraft })
                }}
              >
                {isDraft ? <GitPullRequestArrow /> : <GitPullRequestDraft />}
                {isDraft ? "Ready for review" : "Convert to draft"}
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void openExternal(pr.url)}>
            <ArrowUpRight />
            Open on GitHub
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(pr.url)}>
            <Link2 />
            Copy link
            <DropdownMenuShortcut>⇧⌘C</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(String(pr.number))}>
            <Copy />
            Copy PR number
            <DropdownMenuShortcut>⇧⌘K</DropdownMenuShortcut>
          </DropdownMenuItem>
          {(
            pr.state === "closed"
              ? pr.canReopen
              : pr.state !== "merged" && pr.canClose
          ) ? (
            <>
              <DropdownMenuSeparator />
              {isOpen ? (
                <DropdownMenuItem
                  onSelect={() => {
                    change.reset()
                    setDialog("close")
                    setDialogOpen(true)
                  }}
                  variant="destructive"
                >
                  <GitPullRequestClosed />
                  Close pull request…
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  disabled={change.isPending}
                  onSelect={() => {
                    setDialog("failed")
                    change.mutate({ kind: "close", on: false })
                  }}
                >
                  <GitPullRequestArrow />
                  Reopen pull request
                </DropdownMenuItem>
              )}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <LinkedChatsDialog isOpen={isLinking} onOpenChange={setLinking} pr={pr} />

      {/* Asks before closing, and says why any change from the menu failed. */}
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !change.isPending) setDialogOpen(false)
        }}
        open={isDialogOpen}
      >
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dialog === "close"
                ? `Close #${pr.number}?`
                : "The pull request wasn’t changed"}
            </AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {dialog === "close"
                ? "It closes on GitHub without merging. You can reopen it later."
                : change.error?.message}
            </AlertDialogDescription>
            {dialog === "close" && change.error ? (
              <p className="text-sm text-destructive" role="alert">
                {change.error.message}
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={change.isPending}>
              {dialog === "close" ? "Cancel" : "OK"}
            </AlertDialogCancel>
            {dialog === "close" ? (
              <AlertDialogAction
                disabled={change.isPending}
                onClick={(event) => {
                  // It stays until GitHub answers.
                  event.preventDefault()
                  change.mutate({ kind: "close", on: true })
                }}
                variant="destructive"
              >
                {change.isPending ? <Spinner /> : null}
                Close pull request
              </AlertDialogAction>
            ) : null}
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

/** Copies a text, and says so for a moment. */
function useCopy(): [boolean, (text: string) => void] {
  const [isCopied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const [copy] = useState(() => (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
      },
      () => undefined
    )
  })
  return [isCopied, copy]
}
