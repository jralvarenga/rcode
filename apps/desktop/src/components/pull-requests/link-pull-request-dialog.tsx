import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { useQuery } from "@tanstack/react-query"
import { GitPullRequest } from "lucide-react"
import { useEffect, useState } from "react"

import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { usePullRequestAccounts } from "@/hooks/pull-requests/use-pull-request-inbox"
import { closeLinkDialog, useLinkDialog } from "@/lib/chat/link-dialog"
import { linkPullRequest } from "@/lib/chat/organize"
import {
  readPullRequestUrl,
  readReference,
} from "@/lib/chat/pull-request-links"
import { pullRequestOptions } from "@/lib/chat/pull-requests"
import { showError } from "@/lib/errors"
import { lookupAccount } from "@/lib/pull-requests/accounts"
import { formatNumber, hostName, hostOf } from "@/lib/pull-requests/hosts"
import type { ListedChat } from "@/models/chat"

/** How long typing has to rest before the host is asked. */
const SETTLE_MS = 300

/** Links a pull request to a chat, over whatever page asked for it. */
export function LinkPullRequestDialog() {
  const { chat, visit } = useLinkDialog()
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(chat)
  if (chat && chat !== last) setLast(chat)
  if (!last) return null
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) closeLinkDialog()
      }}
      open={chat !== undefined}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <LinkForm chat={last} key={visit} />
      </DialogContent>
    </Dialog>
  )
}

function LinkForm({ chat }: { chat: Pick<ListedChat, "id" | "folder"> }) {
  const { accounts } = usePullRequestAccounts()
  const { id, folder } = chat
  const [text, setText] = useState("")
  const reference = readReference(text)
  const [settled, setSettled] = useState(reference)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(reference), SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [reference])

  const isNumber = reference?.startsWith("#") ?? false
  const needsLink = isNumber && !folder
  const host = reference && !isNumber ? hostOf(reference) : undefined
  const account = reference
    ? lookupAccount(accounts, isNumber ? folder : undefined, reference)
    : undefined
  const { data, error } = useQuery({
    ...pullRequestOptions(
      isNumber ? folder : undefined,
      settled ?? "",
      account
    ),
    enabled: Boolean(account && settled) && settled === reference && !needsLink,
    retry: false,
    meta: { errorTitle: "Couldn’t look it up" },
  })
  const found = settled === reference ? data : undefined
  const isReading =
    Boolean(reference) && !needsLink && !error && data === undefined

  const problem = needsLink
    ? "This chat has no repository, so paste the whole link."
    : reference && !account
      ? host
        ? `Connect ${hostName(host)} in Settings → Accounts to look it up.`
        : "Connect an account in Settings → Accounts to look it up."
      : text.trim() && !reference
        ? "Paste a link to a pull request or merge request, or type its number."
        : found === null
          ? "Its host doesn’t know it, or this account can’t see it."
          : undefined

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (problem) {
          showError(problem, "Couldn’t link the pull request", {
            id: "link-pull-request",
          })
        }
        if (!found) return
        linkPullRequest(id, found.url)
        closeLinkDialog()
      }}
    >
      <div className="flex flex-col gap-1.5">
        <DialogTitle>Link a pull request</DialogTitle>
        <DialogDescription>
          Paste its link{folder ? ", or type its number" : ""}.
        </DialogDescription>
      </div>
      <InputGroup>
        <InputGroupAddon>
          <GitPullRequest aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Pull request"
          autoComplete="off"
          autoFocus
          onChange={(event) => setText(event.target.value)}
          placeholder={
            folder ? "Link or number" : "https://github.com/owner/name/pull/42"
          }
          spellCheck={false}
          value={text}
        />
      </InputGroup>
      {/* Its room is always there, so the answer moves nothing. */}
      <div className="flex min-h-11 flex-col justify-center text-sm">
        {found ? (
          <div className="flex animate-appear items-center gap-3 motion-reduce:animate-none">
            <PullRequestIcon mergeable={found.mergeable} state={found.state} />
            <div className="min-w-0">
              <p className="truncate font-medium">{found.title}</p>
              <p className="truncate font-mono text-xs text-muted-foreground">
                {readPullRequestUrl(found.url)?.repository}{" "}
                {formatNumber(hostOf(found.url), found.number)}
              </p>
              <p className="mt-1 flex empty:hidden">
                <ConflictsBadge
                  mergeable={found.mergeable}
                  state={found.state}
                />
              </p>
            </div>
          </div>
        ) : isReading && account ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner /> Reading {host ? hostName(host) : "its host"}
          </p>
        ) : null}
      </div>
      <div className="flex justify-end gap-2">
        <Button onClick={closeLinkDialog} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!found && !problem} type="submit">
          Link
        </Button>
      </div>
    </form>
  )
}
