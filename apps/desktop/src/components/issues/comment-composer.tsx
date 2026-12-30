import { Button } from "@repo/ui/components/button"
import { InputGroup, InputGroupTextarea } from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"

import { AttachPictureButton } from "@/components/pictures/attach-picture-button"
import { PictureDrop } from "@/components/pictures/picture-drop"
import { PictureStrip } from "@/components/pictures/picture-strip"
import { usePictureField } from "@/hooks/pictures/use-picture-field"
import { fromMarkdown } from "@/lib/issues/bodies"
import { keepCommentDraft, readCommentDraft } from "@/lib/issues/comment-drafts"
import { changeIssue } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import {
  dropPictures,
  settlePictures,
  withPictures,
} from "@/lib/pictures/pending"
import { takesPictures } from "@/lib/pictures/sites"
import { clearStrip } from "@/lib/pictures/strips"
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
  const canAttach = takesPictures(issue.tracker)
  const field = `comment:${url}`
  const sending = useMutation({
    mutationFn: async (written: string) => {
      const body = await settlePictures({ page: url }, written)
      await changeIssue(url, {
        kind: "comment",
        body: fromMarkdown(body, format),
      })
    },
    onSuccess: (_, written) => {
      write("")
      clearStrip(field)
      dropPictures(written)
    },
    meta: { errorTitle: "Couldn’t send the comment" },
  })
  const { pictures, isDragging, add, remove, boxProps } = usePictureField(
    canAttach ? field : undefined,
    sending.isPending
  )

  function write(next: string): void {
    setText(next)
    keepCommentDraft(url, next)
  }

  function send(): void {
    const body = withPictures(text, pictures)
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
      <InputGroup
        className="h-auto flex-col items-stretch rounded-xl bg-card"
        {...boxProps}
      >
        <InputGroupTextarea
          aria-label={`Comment on this ${term}`}
          className="max-h-80 min-h-20 px-4 py-3"
          disabled={sending.isPending}
          onChange={(event) => write(event.target.value)}
          placeholder="Write a comment, in Markdown"
          value={text}
        />
        <PictureStrip
          className="px-3 pt-0 pb-2"
          onRemove={sending.isPending ? undefined : remove}
          pictures={pictures}
        />
        <footer
          className={cn("flex items-center gap-2 p-2", !canAttach && "pl-4")}
        >
          {canAttach ? (
            <AttachPictureButton
              className="text-muted-foreground"
              disabled={sending.isPending}
              onAdd={add}
            />
          ) : null}
          <p className="mr-auto min-w-0 text-xs text-muted-foreground">
            {commentsInternally
              ? "Only your team sees it, not the customer."
              : `Everyone who can see this ${term} on ${name} reads it.`}
          </p>
          <Button
            disabled={(!text.trim() && !pictures.length) || sending.isPending}
            size="sm"
            title={`Comment (${isMac ? "⌘↵" : "Ctrl ↵"})`}
            type="submit"
          >
            {sending.isPending ? <Spinner /> : null}
            Comment
          </Button>
        </footer>
        {isDragging ? <PictureDrop /> : null}
      </InputGroup>
    </form>
  )
}
