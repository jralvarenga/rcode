import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { cn } from "@repo/ui/lib/utils"
import { FileCode, ListTree, Pencil } from "lucide-react"
import { lazy, Suspense, useState } from "react"

import { Markdown } from "@/components/chat/reply/markdown"
import { cleanBody } from "@/components/pull-requests/pull-request-discussion"
import { PullRequestSection } from "@/components/pull-requests/pull-request-section"
import { readDraft } from "@/lib/pull-requests/description-drafts"

const DescriptionEditor = lazy(
  () => import("@/components/pull-requests/description-editor")
)

interface Props {
  /** What it's about, on its host. */
  url: string
  /** Its Markdown, or `null` until it's read. */
  source: string | null
  /** Off until its host says that this account may. */
  canEdit: boolean
  /** Why it can't be edited here, when the person could expect it. */
  note?: string
  /** What the editor asks for while it's empty. */
  placeholder: string
  onSave: (text: string, before: string) => Promise<void>
}

/** The description, which turns into an editor when it's clicked. */
export function DescriptionSection({
  url,
  source: written,
  canEdit,
  note,
  placeholder,
  onSave,
}: Props) {
  const [isOpen, setOpen] = useState(true)
  const [isRaw, setRaw] = useState(false)
  const [isEditing, setEditing] = useState(() => Boolean(readDraft(url)))
  const body = cleanBody(written ?? "")
  // GitHub's own editor ends lines with \r\n.
  const source = (written ?? "").replaceAll("\r\n", "\n")

  const text = (
    // biome-ignore lint/a11y/noStaticElementInteractions: the pencil does the same for the keyboard
    // biome-ignore lint/a11y/useKeyWithClickEvents: the pencil does the same for the keyboard
    <div
      className={cn(
        "-mx-3 rounded-lg px-3 py-2 transition-colors duration-150 hover:bg-muted/50 motion-reduce:transition-none",
        canEdit && "cursor-text"
      )}
      onClick={(event) => {
        if (!canEdit) return
        const target = event.target as Element
        // Links and buttons do their own thing, and so does selecting text.
        if (target.closest("a, button, input, summary, video")) return
        if (window.getSelection()?.isCollapsed === false) return
        setEditing(true)
      }}
    >
      {written === null ? (
        <div className="flex flex-col gap-2.5 py-1">
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : !body ? (
        <p className="text-sm text-muted-foreground">
          {canEdit ? "Add a description…" : "No description."}
        </p>
      ) : isRaw ? (
        <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
          {body}
        </pre>
      ) : (
        <Markdown
          baseUrl={url}
          isStreaming={false}
          look="document"
          text={body}
        />
      )}
    </div>
  )

  return (
    <PullRequestSection
      actions={
        isEditing ? null : (
          <>
            {canEdit ? (
              <Button
                aria-label="Edit the description"
                className="text-muted-foreground"
                onClick={() => {
                  setOpen(true)
                  setEditing(true)
                }}
                size="icon-xs"
                title="Edit"
                variant="ghost"
              >
                <Pencil aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
            {body ? <ViewToggle isRaw={isRaw} onChange={setRaw} /> : null}
          </>
        )
      }
      isClipped={!isEditing}
      isOpen={isOpen}
      onOpenChange={setOpen}
      title="Description"
    >
      {isEditing && canEdit ? (
        <Suspense fallback={text}>
          <DescriptionEditor
            draft={readDraft(url) ?? { before: source, text: source }}
            onClose={() => setEditing(false)}
            onSave={onSave}
            placeholder={placeholder}
            url={url}
          />
        </Suspense>
      ) : (
        text
      )}
      {note && !canEdit ? (
        <p className="pt-1 text-xs text-muted-foreground">{note}</p>
      ) : null}
    </PullRequestSection>
  )
}

function ViewToggle({
  isRaw,
  onChange,
}: {
  isRaw: boolean
  onChange: (isRaw: boolean) => void
}) {
  const item =
    "h-6 min-w-7 px-1.5 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
  return (
    <ToggleGroup
      aria-label="How the description shows"
      className="rounded-lg bg-muted/60 p-0.5"
      deselectable={false}
      onValueChange={([value]) => onChange(value === "markdown")}
      size="sm"
      spacing={1}
      value={[isRaw ? "markdown" : "rendered"]}
    >
      <ToggleGroupItem
        aria-label="Rendered"
        className={item}
        title="Rendered"
        value="rendered"
      >
        <ListTree aria-hidden="true" className="size-3.5" />
      </ToggleGroupItem>
      <ToggleGroupItem
        aria-label="Markdown"
        className={item}
        title="Markdown"
        value="markdown"
      >
        <FileCode aria-hidden="true" className="size-3.5" />
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
