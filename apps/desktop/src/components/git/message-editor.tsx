import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { lazy, Suspense, useRef } from "react"

import { TitleField } from "@/components/git/title-field"
import type { MessageDraft } from "@/hooks/git/use-message-draft"

const MarkdownEditor = lazy(async () => {
  const { MarkdownEditor } = await import(
    "@/components/projects/description/markdown-editor"
  )
  return { default: MarkdownEditor }
})

/** Git and its hosts cut a commit's first line around here. */
const LONG_TITLE = 72

interface Props {
  draft: MessageDraft
  titleLabel: string
  titlePlaceholder: string
  bodyPlaceholder: string
  /** Counts the title's letters once it gets too long for a commit. */
  countsTitle?: boolean
  /** Git shows the text as it's written, so it goes without escapes. */
  isPlain?: boolean
  isLoading?: boolean
  /** Whether the body can have pictures, which go out with it. */
  canAddPictures?: boolean
  /** The chat's model is writing it. */
  isWriting: boolean
}

/** A title and a Markdown body, written like a page. */
export function MessageEditor({
  draft,
  titleLabel,
  titlePlaceholder,
  bodyPlaceholder,
  countsTitle,
  isPlain,
  isLoading,
  canAddPictures,
  isWriting,
}: Props) {
  const box = useRef<HTMLDivElement>(null)
  const length = draft.title.length
  if (isLoading) return <TextSkeleton hasTitle />
  return (
    <div
      aria-busy={isWriting}
      className={cn(
        "flex min-h-0 flex-1 flex-col transition-opacity",
        isWriting && "animate-pulse opacity-50 motion-reduce:animate-none"
      )}
      inert={isWriting}
      ref={box}
    >
      <div className="flex shrink-0 items-baseline gap-3 px-5 pt-5">
        <TitleField
          aria-label={titleLabel}
          autoFocus
          onChange={(event) => draft.setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return
            // The form takes ⌘↵. Enter alone goes on to the body.
            if (event.metaKey || event.ctrlKey) return
            event.preventDefault()
            box.current
              ?.querySelector<HTMLElement>(
                ".rcode-editor-page[contenteditable], textarea"
              )
              ?.focus()
          }}
          placeholder={titlePlaceholder}
          value={draft.title}
        />
        {countsTitle && length > LONG_TITLE && (
          <span
            className="shrink-0 font-mono text-xs text-warning"
            title={`First lines are cut after ${LONG_TITLE} letters`}
          >
            {length}/{LONG_TITLE}
          </span>
        )}
      </div>
      <Suspense fallback={<TextSkeleton />}>
        <MarkdownEditor
          isPlain={isPlain}
          key={draft.opened.key}
          layout="pane"
          onChange={draft.setBody}
          pictures={canAddPictures ? { canAdd: true } : undefined}
          placeholder={bodyPlaceholder}
          value={draft.opened.body}
        />
      </Suspense>
    </div>
  )
}

function TextSkeleton({ hasTitle }: { hasTitle?: boolean }) {
  return (
    <div aria-hidden="true" className="flex flex-1 flex-col gap-3 p-5">
      {hasTitle && <Skeleton className="mb-2 h-7 w-2/3" />}
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  )
}
