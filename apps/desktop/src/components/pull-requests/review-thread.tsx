import { cn } from "@repo/ui/lib/utils"
import { CheckCircle2, ChevronRight } from "lucide-react"
import { useState } from "react"

import { Markdown } from "@/components/chat/reply/markdown"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { cleanBody } from "@/components/pull-requests/pull-request-discussion"
import { formatRelativeTime } from "@/lib/utils"
import type { ReviewThread } from "@/models/pull-request"

interface Props {
  thread: ReviewThread
  url: string
}

/**
 * A conversation on one line of the diff, drawn under that line. A resolved
 * one folds to a single row that opens it again.
 */
export function ReviewThreadCard({ thread, url }: Props) {
  const [opened, setOpen] = useState(false)
  const [wasResolved, setWasResolved] = useState(thread.resolved)
  if (wasResolved !== thread.resolved) {
    setWasResolved(thread.resolved)
    setOpen(false)
  }
  const isOpen = !thread.resolved || opened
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
          <ol
            className={cn(
              "flex min-h-0 flex-col divide-y divide-border/60 overflow-hidden",
              thread.resolved && "border-t border-border/60"
            )}
          >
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
        </div>
      </div>
    </div>
  )
}
