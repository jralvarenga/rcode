import { Button } from "@repo/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { Spinner } from "@repo/ui/components/spinner"
import { Textarea } from "@repo/ui/components/textarea"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { ChevronDown, X } from "lucide-react"
import { useState } from "react"

import { AgentReviewButton } from "@/components/pull-requests/agent-review-button"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { useAgentReviewChat } from "@/hooks/pull-requests/use-agent-review"
import { countLineComments, withLineComments } from "@/lib/line-comments/format"
import { pullRequestTerm } from "@/lib/pull-requests/hosts"
import { sendReview } from "@/lib/pull-requests/queries"
import {
  changeReview,
  type ReviewDraft,
  readReview,
  removePending,
  useReviewDraft,
} from "@/lib/pull-requests/review-drafts"
import type { PullRequestDetail, Verdict } from "@/models/pull-request"

const verdicts: { id: Verdict; label: string; submit: string }[] = [
  { id: "approve", label: "Approve", submit: "Approve" },
  { id: "comment", label: "Comment", submit: "Submit comment" },
  {
    id: "requestChanges",
    label: "Request changes",
    submit: "Request changes",
  },
]

/**
 * Opens a form that sends a review to the host, or hands it to an agent. Only
 * the verdicts the host has are offered.
 */
export function ReviewButton({ pr }: { pr: PullRequestDetail }) {
  const [isOpen, setOpen] = useState(false)
  const kept = useReviewDraft(pr.url)
  const available = verdicts.filter(({ id }) => pr.supports[id])
  const isMineOnly = pr.isMine && pr.supports.comment
  const draft = available.some(({ id }) => id === kept.verdict)
    ? kept
    : { ...kept, verdict: available[0]?.id ?? kept.verdict }
  const sending = useMutation({
    mutationFn: (sent: ReviewDraft) => sendReview(pr, sent),
    onSuccess: (_, sent) => {
      // Comments added meanwhile are for the next review.
      const ids = new Set(sent.comments.map(({ id }) => id))
      changeReview(pr.url, {
        body: "",
        verdict: "comment",
        comments: readReview(pr.url).comments.filter(({ id }) => !ids.has(id)),
      })
      setOpen(false)
    },
    meta: { errorTitle: "Couldn’t send the review" },
  })
  const review = useAgentReviewChat(pr)
  const { comments } = draft
  const stale = comments.filter(({ commit }) => commit !== pr.headSha).length
  const canSend =
    !sending.isPending &&
    (pr.state === "open" || pr.state === "draft") &&
    available.some(({ id }) => id === draft.verdict) &&
    (!isMineOnly || draft.verdict === "comment") &&
    !stale &&
    (draft.verdict === "approve" ||
      Boolean(draft.body.trim()) ||
      (draft.verdict === "comment" && comments.length > 0))

  function change(next: Partial<ReviewDraft>): void {
    changeReview(pr.url, { verdict: draft.verdict, ...next })
  }

  return (
    <Popover onOpenChange={setOpen} open={isOpen}>
      <PopoverTrigger render={<Button className="group" size="sm" />}>
        {review?.activity === "running" ? (
          <>
            <Spinner aria-hidden="true" />
            Reviewing
          </>
        ) : (
          <>
            {review?.activity === "waiting" ? (
              <ChatActivity chat={review} />
            ) : null}
            Review
            {comments.length > 0 && (
              <span className="rounded-full bg-primary-foreground/20 px-1.5 text-xs tabular-nums">
                {comments.length}
                <span className="sr-only"> line comments</span>
              </span>
            )}
          </>
        )}
        <ChevronDown
          aria-hidden="true"
          className="transition-transform duration-200 group-aria-expanded:rotate-180 motion-reduce:transition-none"
        />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-88" sideOffset={8}>
        <form
          className="flex flex-col gap-4"
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) {
              return
            }
            event.preventDefault()
            if (canSend) sending.mutate(draft)
          }}
          onSubmit={(event) => {
            event.preventDefault()
            if (canSend) sending.mutate(draft)
          }}
        >
          {/* The background is apart, so the fade doesn't mask it. */}
          <div className="overflow-hidden rounded-lg bg-muted/60 focus-within:ring-2 focus-within:ring-ring/50">
            <Textarea
              aria-label="Review"
              autoFocus
              className="max-h-72 min-h-24 scroll-fade resize-none overflow-y-auto rounded-none border-0 bg-transparent px-3 py-2.5 shadow-none dark:bg-transparent"
              onChange={(event) => change({ body: event.target.value })}
              placeholder="Leave a review…"
              // Disabling it would drop the focus, and ⌘↵ with it.
              readOnly={sending.isPending}
              value={draft.body}
            />
          </div>

          {comments.length > 0 && (
            <div className="-mt-1 flex flex-col gap-1.5">
              <p className="text-xs text-muted-foreground">
                {countLineComments(comments.length)}, only on this computer
                until you submit
              </p>
              <ul className="flex max-h-48 scroll-fade flex-col gap-1 overflow-y-auto">
                {comments.map(({ id, path, label, body, commit }) => (
                  <li className="flex items-start gap-1" key={id}>
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate font-mono text-xs text-muted-foreground"
                        title={path}
                      >
                        {path.split("/").at(-1)} {label}
                      </p>
                      <p className="line-clamp-2 wrap-anywhere">{body}</p>
                      {commit !== pr.headSha && (
                        <p className="text-xs text-warning">
                          Its lines changed since
                        </p>
                      )}
                    </div>
                    <Button
                      aria-label={`Remove the comment on ${path} ${label}`}
                      disabled={sending.isPending}
                      onClick={() => removePending(pr.url, [id])}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
              {stale > 0 && (
                <p className="text-xs text-muted-foreground">
                  New commits came in. Open Files to find the lines again, and
                  remove the comments whose lines are gone.
                </p>
              )}
            </div>
          )}

          {available.length ? (
            <RadioGroup
              aria-label="Verdict"
              className="gap-1"
              disabled={sending.isPending}
              onValueChange={(verdict) =>
                change({ verdict: verdict as Verdict })
              }
              value={draft.verdict}
            >
              {available.map(({ id, label }) => {
                const isOff = isMineOnly && id !== "comment"
                return (
                  // biome-ignore lint/a11y/noLabelWithoutControl: the radio is inside
                  <label
                    className={cn(
                      "flex h-8 items-center gap-2.5 text-muted-foreground transition-colors duration-150 has-data-checked:text-foreground",
                      isOff
                        ? "opacity-50"
                        : "cursor-pointer hover:text-foreground"
                    )}
                    key={id}
                  >
                    <RadioGroupItem disabled={isOff} value={id} />
                    {label}
                  </label>
                )
              })}
            </RadioGroup>
          ) : null}
          {isMineOnly && available.length > 1 ? (
            <p className="-mt-2 text-muted-foreground">
              {pr.host === "github"
                ? "It’s your pull request, so GitHub only lets you comment."
                : `It’s your ${pullRequestTerm(pr.host)}, so you can only comment.`}
            </p>
          ) : null}

          <div className="flex flex-col gap-2">
            <AgentReviewButton
              notes={withLineComments(
                draft.body.trim(),
                comments.map(({ body, ...comment }) => ({
                  ...comment,
                  text: body,
                  language: "diff",
                  place: pr.url,
                }))
              )}
              pr={pr}
            />
            {available.length ? (
              <Button
                className="w-full"
                disabled={!canSend}
                title="Submit (⌘↵)"
                type="submit"
              >
                {sending.isPending ? <Spinner /> : null}
                {verdicts.find(({ id }) => id === draft.verdict)?.submit}
              </Button>
            ) : null}
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
