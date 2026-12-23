import { Button } from "@repo/ui/components/button"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { cn } from "@repo/ui/lib/utils"
import { FileCode, ListTree, Pencil } from "lucide-react"
import { lazy, Suspense, useState } from "react"

import { Markdown } from "@/components/chat/reply/markdown"
import { cleanBody } from "@/components/pull-requests/pull-request-discussion"
import { PullRequestSection } from "@/components/pull-requests/pull-request-section"
import { readDraft } from "@/lib/pull-requests/description-drafts"
import type { PullRequestDetail } from "@/models/pull-request"

const DescriptionEditor = lazy(
  () => import("@/components/pull-requests/description-editor")
)

/** The description, which turns into an editor when it's clicked. */
export function PullRequestDescription({ pr }: { pr: PullRequestDetail }) {
  const [isRaw, setRaw] = useState(false)
  const [isEditing, setEditing] = useState(() => Boolean(readDraft(pr.url)))
  const body = cleanBody(pr.body)
  // GitHub's own editor ends lines with \r\n.
  const source = pr.body.replaceAll("\r\n", "\n")

  const text = (
    // biome-ignore lint/a11y/noStaticElementInteractions: the pencil does the same for the keyboard
    // biome-ignore lint/a11y/useKeyWithClickEvents: the pencil does the same for the keyboard
    <div
      className={cn(
        "-mx-3 rounded-lg px-3 py-2 transition-colors duration-150 hover:bg-muted/50 motion-reduce:transition-none",
        pr.canEdit && "cursor-text"
      )}
      onClick={(event) => {
        if (!pr.canEdit) return
        const target = event.target as Element
        // Links and buttons do their own thing, and so does selecting text.
        if (target.closest("a, button, input, summary, video")) return
        if (window.getSelection()?.isCollapsed === false) return
        setEditing(true)
      }}
    >
      {!body ? (
        <p className="text-sm text-muted-foreground">
          {pr.canEdit ? "Add a description…" : "No description."}
        </p>
      ) : isRaw ? (
        <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
          {body}
        </pre>
      ) : (
        <Markdown isStreaming={false} look="document" text={body} />
      )}
    </div>
  )

  return (
    <PullRequestSection
      actions={
        isEditing ? null : (
          <>
            {pr.canEdit ? (
              <Button
                aria-label="Edit the description"
                className="text-muted-foreground"
                onClick={() => setEditing(true)}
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
      title="Description"
    >
      {isEditing ? (
        <Suspense fallback={text}>
          <DescriptionEditor
            draft={readDraft(pr.url) ?? { before: source, text: source }}
            onClose={() => setEditing(false)}
            url={pr.url}
          />
        </Suspense>
      ) : (
        text
      )}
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
