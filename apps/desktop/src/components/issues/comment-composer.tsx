import { Button } from "@repo/ui/components/button"
import { InputGroup, InputGroupTextarea } from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"

import { fromMarkdown } from "@/lib/issues/bodies"
import { keepCommentDraft, readCommentDraft } from "@/lib/issues/comment-drafts"
import { changeIssue } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import { hasModifier, isMac } from "@/lib/platform"
import type { IssueDetail } from "@/models/issue"

interface Props {
  issue: IssueDetail
}

/** Writes a comment, as the account that is connected. */
export function CommentComposer({ issue }: Props) {
  const { url, format, commentsInternally } = issue
  const { name, term } = trackerWords(issue.tracker)
  const [text, setText] = useState(() => readCommentDraft(url))
  const sending = useMutation({
    mutationFn: (body: string) =>
      changeIssue(url, { kind: "comment", body: fromMarkdown(body, format) }),
    onSuccess: () => write(""),
    meta: { errorTitle: "Couldn’t send the comment" },
  })

  function write(next: string): void {
    setText(next)
    keepCommentDraft(url, next)
  }

  function send(): void {
    const body = text.trim()
    if (body && !sending.isPending) sending.mutate(body)
  }

  return (
    <form
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !hasModifier(event)) return
        event.preventDefault()
        send()
      }}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <InputGroup className="h-auto flex-col items-stretch rounded-xl bg-card">
        <InputGroupTextarea
          aria-label={`Comment on this ${term}`}
          className="max-h-80 min-h-20 px-4 py-3"
          disabled={sending.isPending}
          onChange={(event) => write(event.target.value)}
          placeholder="Write a comment, in Markdown"
          value={text}
        />
        <footer className="flex items-center gap-3 p-2 pl-4">
          <p className="mr-auto min-w-0 text-xs text-muted-foreground">
            {commentsInternally
              ? "Only your team sees it, not the customer."
              : `Everyone who can see this ${term} on ${name} reads it.`}
          </p>
          <Button
            disabled={!text.trim() || sending.isPending}
            size="sm"
            title={`Comment (${isMac ? "⌘↵" : "Ctrl ↵"})`}
            type="submit"
          >
            {sending.isPending ? <Spinner /> : null}
            Comment
          </Button>
        </footer>
      </InputGroup>
    </form>
  )
}
