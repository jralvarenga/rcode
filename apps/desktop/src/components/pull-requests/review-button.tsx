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

import { AttachPictureButton } from "@/components/pictures/attach-picture-button"
import { PictureDrop } from "@/components/pictures/picture-drop"
import { PictureStrip } from "@/components/pictures/picture-strip"
import { AgentReviewButton } from "@/components/pull-requests/agent-review-button"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { usePictureField } from "@/hooks/pictures/use-picture-field"
import { useAgentReviewChat } from "@/hooks/pull-requests/use-agent-review"
import { countLineComments, withLineComments } from "@/lib/line-comments/format"
import {
  dropPictures,
  splitPictures,
  withPictures,
} from "@/lib/pictures/pending"
import { pageTakesPictures } from "@/lib/pictures/sites"
import { clearStrip } from "@/lib/pictures/strips"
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
  const field = `review:${pr.url}`
  const canAttach = pageTakesPictures(pr.url)
  const sending = useMutation({
    mutationFn: (sent: ReviewDraft) => sendReview(pr, sent),
    onSuccess: (_, sent) => {
      clearStrip(field)
      dropPictures(sent.body)
      for (const { body } of sent.comments) dropPictures(body)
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
  const { pictures, isDragging, add, remove, boxProps } = usePictureField(
    canAttach ? field : undefined,
    sending.isPending
  )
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
      pictures.length > 0 ||
      (draft.verdict === "comment" && comments.length > 0))

  function send(): void {
    if (!canSend) return
    sending.mutate({ ...draft, body: withPictures(draft.body, pictures) })
  }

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
            send()
          }}
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        >
          {/* The background is apart, so the fade doesn't mask it. */}
          <div
            className="relative overflow-hidden rounded-lg bg-muted/60 focus-within:ring-2 focus-within:ring-ring/50"
            {...boxProps}
          >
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
            <PictureStrip
              className="px-2.5 pt-0 pb-1"
              onRemove={sending.isPending ? undefined : remove}
              pictures={pictures}
            />
            {canAttach ? (
              <div className="px-1.5 pb-1.5">
                <AttachPictureButton
                  className="text-muted-foreground"
                  disabled={sending.isPending}
                  onAdd={add}
                />
              </div>
            ) : null}
            {isDragging ? <PictureDrop /> : null}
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
                      <p className="line-clamp-2 wrap-anywhere">
                        {describeComment(body)}
                      </p>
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
                  text: splitPictures(body).text,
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

/** A comment in a line: what it says, and how many pictures it has. */
function describeComment(body: string): string {
  const { text, pictures, missing } = splitPictures(body)
  const count = pictures.length + missing
  const images = count && `${count} ${count === 1 ? "picture" : "pictures"}`
  return [text, images].filter(Boolean).join(" · ")
}
