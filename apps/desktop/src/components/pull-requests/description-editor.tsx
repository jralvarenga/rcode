import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { useRef, useState } from "react"

import { MarkdownEditor } from "@/components/projects/description/markdown-editor"
import {
  type DescriptionDraft,
  dropDraft,
  keepDraft,
} from "@/lib/pull-requests/description-drafts"
import { changePullRequest } from "@/lib/pull-requests/queries"

interface Props {
  url: string
  /** What to go on from, which can be an edit left without saving. */
  draft: DescriptionDraft
  onClose: () => void
}

/**
 * Writes the description in its place. Nothing reaches GitHub before Save, and
 * leaving the page keeps what was written.
 */
export function DescriptionEditor({ url, draft, onClose }: Props) {
  const [opened] = useState(draft)
  const [text, setText] = useState(opened.text)
  // A table keeps what is typed in a cell to itself until it's left.
  const [isInTable, setInTable] = useState(false)
  const latest = useRef(opened.text)
  const isBusy = useRef(false)
  const isChanged = text.trimEnd() !== opened.before.trimEnd() || isInTable
  const saving = useMutation({
    mutationFn: (body: string) =>
      changePullRequest(url, { kind: "body", body, expected: opened.before }),
    onSuccess: () => {
      dropDraft(url)
      onClose()
    },
  })

  function change(next: string): void {
    latest.current = next
    setText(next)
    setInTable(false)
    keepDraft(url, { before: opened.before, text: next })
  }

  async function save(): Promise<void> {
    if (isBusy.current || saving.isPending) return
    isBusy.current = true
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    await new Promise((resolve) => setTimeout(resolve))
    isBusy.current = false
    const body = latest.current.trimEnd()
    if (body !== opened.before.trimEnd()) saving.mutate(body)
    else cancel()
  }

  function cancel(): void {
    dropDraft(url)
    onClose()
  }

  return (
    <form
      className="-mx-3 rounded-lg bg-background ring-1 ring-border"
      onKeyDown={(event) => {
        const isSave = event.key === "s" || event.key === "Enter"
        if (!isSave || !(event.metaKey || event.ctrlKey)) return
        event.preventDefault()
        event.stopPropagation()
        void save()
      }}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div inert={saving.isPending}>
        <MarkdownEditor
          isInline
          onChange={change}
          onTableInput={() => setInTable(true)}
          placeholder="Say what this pull request does and why."
          value={opened.text}
        />
      </div>
      <footer className="sticky bottom-0 z-10 flex items-center gap-2 rounded-b-lg border-t border-border bg-background p-2 pl-3">
        <p
          className="mr-auto min-w-0 text-sm wrap-anywhere text-muted-foreground"
          role={saving.error ? "alert" : undefined}
        >
          {saving.error ? (
            <span className="text-destructive">{saving.error.message}</span>
          ) : isChanged ? (
            "Not saved yet"
          ) : null}
        </p>
        {saving.error ? (
          <Button
            onClick={() => void navigator.clipboard.writeText(latest.current)}
            size="sm"
            variant="ghost"
          >
            Copy my text
          </Button>
        ) : null}
        <Button
          disabled={saving.isPending}
          onClick={cancel}
          size="sm"
          variant="ghost"
        >
          {isChanged ? "Discard" : "Cancel"}
        </Button>
        <Button
          disabled={!isChanged || saving.isPending}
          size="sm"
          title="Save (⌘S)"
          type="submit"
        >
          {saving.isPending ? <Spinner /> : null}
          Save
        </Button>
      </footer>
    </form>
  )
}

export default DescriptionEditor
