import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { Pencil } from "lucide-react"
import { useState } from "react"

import { TitleField } from "@/components/git/title-field"
import { changeIssue } from "@/lib/issues/queries"
import type { IssueSummary } from "@/models/issue"

interface Props {
  issue: IssueSummary
  canEdit: boolean
}

/** Its title, which turns into a field in its place. */
export function IssueTitle({ issue, canEdit }: Props) {
  const [text, setText] = useState<string>()
  const saving = useMutation({
    mutationFn: (title: string) =>
      changeIssue(issue.url, { kind: "title", title }),
    onSuccess: () => setText(undefined),
    meta: { errorTitle: "Couldn’t save the title" },
  })

  if (text === undefined) {
    return (
      <div className="group/title flex items-start gap-2">
        <h2 className="min-w-0 text-3xl leading-tight font-medium text-balance wrap-anywhere">
          {issue.title}
        </h2>
        {canEdit ? (
          <Button
            aria-label="Edit the title"
            className="mt-1.5 text-muted-foreground opacity-0 group-hover/title:opacity-100 focus-visible:opacity-100"
            onClick={() => setText(issue.title)}
            size="icon-xs"
            title="Edit the title"
            variant="ghost"
          >
            <Pencil aria-hidden="true" className="size-3.5" />
          </Button>
        ) : null}
      </div>
    )
  }

  const title = text.trim()
  return (
    <form
      className="flex items-center gap-2"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || saving.isPending) return
        event.stopPropagation()
        setText(undefined)
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (!title || saving.isPending) return
        if (title === issue.title) setText(undefined)
        else saving.mutate(title)
      }}
    >
      <TitleField
        aria-label="Title"
        autoFocus
        className="flex-1 border-b text-3xl leading-tight"
        disabled={saving.isPending}
        onChange={(event) => setText(event.target.value)}
        value={text}
      />
      <Button
        disabled={saving.isPending}
        onClick={() => setText(undefined)}
        size="sm"
        type="button"
        variant="ghost"
      >
        Cancel
      </Button>
      <Button disabled={!title || saving.isPending} size="sm" type="submit">
        {saving.isPending ? <Spinner /> : null}
        Save
      </Button>
    </form>
  )
}
