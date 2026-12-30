import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import {
  CheckCircle2,
  ChevronRight,
  MessageSquarePlus,
  Reply,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Markdown } from "@/components/chat/reply/markdown"
import { LineCommentEditor } from "@/components/line-comments/line-comment-editor"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { cleanBody } from "@/components/pull-requests/pull-request-discussion"
import { dropPictures, settlePictures } from "@/lib/pictures/pending"
import { pageTakesPictures } from "@/lib/pictures/sites"
import { clearStrip, dropStrip, readStrip } from "@/lib/pictures/strips"
import { changePullRequest } from "@/lib/pull-requests/queries"
import { formatRelativeTime } from "@/lib/utils"
import type { ReviewThread } from "@/models/pull-request"

interface Props {
  thread: ReviewThread
  url: string
  /** Hands the conversation to the agent of the pull request's chat. */
  onAddToChat: () => void
}

/** Replies not sent yet, since a thread out of view isn't drawn. */
const replies = new Map<string, string>()

/**
 * A conversation on one line of the diff, drawn under that line. A resolved
 * one folds to a single row that opens it again.
 */
export function ReviewThreadCard({ thread, url, onAddToChat }: Props) {
  const [opened, setOpen] = useState(false)
  const [wasResolved, setWasResolved] = useState(thread.resolved)
  if (wasResolved !== thread.resolved) {
    setWasResolved(thread.resolved)
    setOpen(false)
  }
  const isOpen = !thread.resolved || opened
  const [isReplying, setReplying] = useState(
    replies.has(thread.id) || readStrip(`reply:${thread.id}`).length > 0
  )
  const field = `reply:${thread.id}`
  const text = useRef(replies.get(thread.id) ?? "")
  const replying = useMutation({
    mutationFn: async (written: string) => {
      const body = await settlePictures({ page: url }, written)
      await changePullRequest(url, { kind: "reply", thread: thread.id, body })
    },
    onSuccess: (_, written) => {
      clearStrip(field)
      dropPictures(written)
      stopReplying()
    },
    meta: { errorTitle: "Couldn’t send the reply" },
  })
  const resolving = useMutation({
    mutationFn: (on: boolean) =>
      changePullRequest(url, { kind: "resolve", thread: thread.id, on }),
    meta: {
      errorTitle: thread.resolved
        ? "Couldn’t open it again"
        : "Couldn’t resolve it",
    },
  })

  function stopReplying(): void {
    dropStrip(field)
    replies.delete(thread.id)
    text.current = ""
    setReplying(false)
  }

  // Keeps what is written when it scrolls out of view.
  useEffect(
    () => () => {
      if (text.current.trim()) replies.set(thread.id, text.current)
      else replies.delete(thread.id)
    },
    [thread.id]
  )

  const now = new Date()
  const [first] = thread.comments
  const people = [
    ...new Set(thread.comments.map((c) => c.person?.login ?? "someone")),
  ]

  return (
    <div className="px-3 py-2 font-sans">
      <div className="overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs">
        {thread.resolved ? (
          <button
            aria-expanded={isOpen}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-muted-foreground transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={() => setOpen((open) => !open)}
            type="button"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn(
                "size-3.5 transition-transform duration-250 ease-panel motion-reduce:transition-none",
                isOpen && "rotate-90"
              )}
            />
            <CheckCircle2
              aria-hidden="true"
              className="size-3.5 text-success"
            />
            <span className="min-w-0 flex-1 truncate">
              Resolved · {people.join(", ")}
            </span>
            <span className="font-mono text-xs">
              {thread.commentCount ?? thread.comments.length}
            </span>
          </button>
        ) : null}
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-250 ease-panel motion-reduce:transition-none",
            isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          )}
          inert={!isOpen}
        >
          <div
            className={cn(
              "flex min-h-0 flex-col overflow-hidden",
              thread.resolved && "border-t border-border/60"
            )}
          >
            <ol className="flex flex-col divide-y divide-border/60">
              {thread.comments.map((comment) => (
                <li className="flex gap-2.5 px-3 py-2.5" key={comment.id}>
                  <PersonAvatar person={comment.person} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex items-center gap-1.5 text-sm">
                      <span className="font-medium">
                        {comment.person?.login ?? "Someone"}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatRelativeTime(new Date(comment.at), now)} ago
                      </span>
                      {comment === first && !thread.resolved ? (
                        <span className="ml-auto rounded-full bg-question/10 px-1.5 text-xs text-question">
                          Open
                        </span>
                      ) : null}
                    </p>
                    <Markdown
                      baseUrl={url}
                      isStreaming={false}
                      look="document"
                      text={cleanBody(comment.body)}
                    />
                  </div>
                </li>
              ))}
            </ol>
            {isReplying ? (
              <div className="border-t border-border/60 p-2">
                <LineCommentEditor
                  isPending={replying.isPending}
                  label={`Reply on ${thread.path}`}
                  onCancel={stopReplying}
                  onSubmit={(body) => replying.mutate(body)}
                  pictureField={pageTakesPictures(url) ? field : undefined}
                  placeholder="Write a reply…"
                  submitLabel="Reply"
                  text={text}
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1 border-t border-border/60 p-1.5">
                {thread.canReply && (
                  <Button
                    onClick={() => setReplying(true)}
                    size="xs"
                    variant="ghost"
                  >
                    <Reply />
                    Reply
                  </Button>
                )}
                {thread.canResolve && (
                  <Button
                    disabled={resolving.isPending}
                    onClick={() => resolving.mutate(!thread.resolved)}
                    size="xs"
                    variant="ghost"
                  >
                    {resolving.isPending ? <Spinner /> : <CheckCircle2 />}
                    {thread.resolved ? "Open again" : "Resolve"}
                  </Button>
                )}
                <Button
                  className="ml-auto"
                  onClick={onAddToChat}
                  size="xs"
                  variant="ghost"
                >
                  <MessageSquarePlus />
                  Add to agent
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
