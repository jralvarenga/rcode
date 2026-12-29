import type { CodeViewItem } from "@pierre/diffs"
import {
  CodeView,
  type CodeViewHandle,
  type CodeViewProps,
} from "@pierre/diffs/react"
import { type Ref, useMemo } from "react"

import { LineCommentCard } from "@/components/line-comments/line-comment-card"
import { LineCommentEditor } from "@/components/line-comments/line-comment-editor"
import { useThemeColors } from "@/hooks/appearance/use-theme-colors"
import { linesOf, useLineDraft } from "@/hooks/line-comments/use-line-draft"
import { diffThemeCSS } from "@/lib/appearance/diffs"
import { addLineComment, removeLineComment } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { anchorOf, findQuoted } from "@/lib/line-comments/lines"
import { versionOf } from "@/lib/line-comments/version"
import type { LineComment } from "@/models/line-comment"

/** What sits under a line: comments, and the one being written. */
export type Notes = { comments: LineComment[]; isWriting: boolean }

interface Props
  extends Pick<
    CodeViewProps<Notes, undefined>,
    "options" | "renderHeaderMetadata" | "style"
  > {
  /** The chat whose next message takes the comments. */
  chatId: string
  /** Where these lines are read, so comments show only here. */
  place: "changes" | "file"
  /** The files. Their version says when their lines are others. */
  items: CodeViewItem<Notes>[]
  ref?: Ref<CodeViewHandle<Notes, undefined>>
}

/**
 * Diffs or files whose lines can be commented on for a chat's agent. The
 * comments wait in the composer and go with the next message, all together.
 */
export function CommentedCode({
  chatId,
  place,
  items,
  options,
  ...view
}: Props) {
  const comments = useChatStore(({ drafts }) => drafts[chatId]?.lineComments)
  const writing = useLineDraft(items)
  const colors = useThemeColors()
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the colors change
  const unsafeCSS = useMemo(() => diffThemeCSS(), [colors])
  const { draft, picked, text, close } = writing

  const shown = useMemo(
    () =>
      items.map((item): CodeViewItem<Notes> => {
        const path = item.type === "diff" ? item.fileDiff.name : item.file.name
        const lines = linesOf(item)
        const notes = new Map<number, Notes>()
        const at = (index: number): Notes => {
          const known = notes.get(index) ?? { comments: [], isWriting: false }
          notes.set(index, known)
          return known
        }
        for (const comment of comments ?? []) {
          if (comment.place !== place || comment.path !== path) continue
          const found = findQuoted(lines, comment)
          if (found) at(found.end).comments.push(comment)
        }
        if (picked && draft?.itemId === item.id) at(picked.end).isWriting = true
        const annotations = [...notes].flatMap(([index, metadata]) => {
          const line = lines[index]
          return line ? [{ ...anchorOf(line), metadata }] : []
        })
        const version = versionOf(
          item.version ?? 0,
          ...annotations.flatMap(({ side, lineNumber, metadata }) => [
            side,
            lineNumber,
            metadata.isWriting,
            ...metadata.comments.map(({ id }) => id),
          ])
        )
        return { ...item, annotations, version }
      }),
    [items, comments, place, draft, picked]
  )

  /** Leaves the comment in the composer, without any text to only quote. */
  function add(said: string): void {
    if (!draft) return
    const { itemId: _, ...lines } = draft
    addLineComment(chatId, {
      ...lines,
      id: crypto.randomUUID(),
      place,
      text: said,
    })
    close()
  }

  function renderNotes({ metadata }: { metadata: Notes }) {
    return (
      <div className="flex max-w-2xl flex-col gap-2 px-3 py-2">
        {metadata.comments.map((comment) => (
          <LineCommentCard
            key={comment.id}
            note={comment.text ? undefined : "Quoted in your next message"}
            onRemove={() => removeLineComment(chatId, comment.id)}
            text={comment.text}
          />
        ))}
        {metadata.isWriting && draft && (
          <LineCommentEditor
            label={`Comment on ${draft.path} ${draft.label}`}
            onCancel={close}
            onSubmit={add}
            other={{ label: "Quote", allowsEmpty: true, onAction: add }}
            submitLabel="Comment"
            text={text}
          />
        )}
      </div>
    )
  }

  return (
    <CodeView<Notes, undefined>
      className="h-full scroll-fade overflow-y-auto overscroll-contain"
      items={shown}
      onSelectedLinesChange={writing.onSelect}
      options={{ unsafeCSS, ...options, ...writing.options }}
      renderAnnotation={(...[annotation]) => renderNotes(annotation)}
      selectedLines={writing.selected}
      {...view}
    />
  )
}
