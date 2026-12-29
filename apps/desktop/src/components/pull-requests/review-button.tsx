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
import { ChevronDown } from "lucide-react"
import { useState } from "react"

import { AgentReviewButton } from "@/components/pull-requests/agent-review-button"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { useAgentReviewChat } from "@/hooks/pull-requests/use-agent-review"
import { pullRequestTerm } from "@/lib/pull-requests/hosts"
import { changePullRequest } from "@/lib/pull-requests/queries"
import {
  dropReview,
  keepReview,
  type ReviewDraft,
  readReview,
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
  const [kept, setDraft] = useState(() => readReview(pr.url))
  const available = verdicts.filter(({ id }) => pr.supports[id])
  const isMineOnly = pr.isMine && pr.supports.comment
  const draft = available.some(({ id }) => id === kept.verdict)
    ? kept
    : { ...kept, verdict: available[0]?.id ?? kept.verdict }
  const sending = useMutation({
    mutationFn: ({ body, verdict }: ReviewDraft) =>
      changePullRequest(pr.url, {
        kind: "review",
        verdict,
        body: body.trim(),
        commit: pr.headSha,
      }),
    onSuccess: () => {
      dropReview(pr.url)
      setDraft(readReview(pr.url))
      setOpen(false)
    },
    meta: { errorTitle: "Couldn’t send the review" },
  })
  const review = useAgentReviewChat(pr)
  const canSend =
    !sending.isPending &&
    (pr.state === "open" || pr.state === "draft") &&
    available.some(({ id }) => id === draft.verdict) &&
    (!isMineOnly || draft.verdict === "comment") &&
    (draft.verdict === "approve" || Boolean(draft.body.trim()))

  function change(next: Partial<ReviewDraft>): void {
    const changed = { ...draft, ...next }
    setDraft(changed)
    keepReview(pr.url, changed)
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
            <AgentReviewButton notes={draft.body} pr={pr} />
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
