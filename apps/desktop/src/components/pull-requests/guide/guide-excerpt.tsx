import {
  type DiffLineAnnotation,
  type FileDiffMetadata,
  parsePatchFiles,
  type SelectedLineRange,
} from "@pierre/diffs"
import { FileDiff } from "@pierre/diffs/react"
import { Button } from "@repo/ui/components/button"
import { MessageSquarePlus } from "lucide-react"
import { useMemo, useRef, useState } from "react"

import { LineCommentEditor } from "@/components/line-comments/line-comment-editor"
import { useThemeColors } from "@/hooks/appearance/use-theme-colors"
import { useResolvedTheme } from "@/hooks/use-resolved-theme"
import { diffThemeCSS } from "@/lib/appearance/diffs"
import {
  anchorOf,
  diffLines,
  labelLines,
  type Picked,
  pickLines,
  quoteLines,
} from "@/lib/line-comments/lines"
import { pageTakesPictures } from "@/lib/pictures/sites"
import { clearStrip, dropStrip } from "@/lib/pictures/strips"
import { addPending, anchorComment } from "@/lib/pull-requests/review-drafts"
import type { LineComment } from "@/models/line-comment"
import type { GuideExcerpt as Excerpt, GuideNote } from "@/models/review-guide"

/** What sits under a line: the stop's notes, and the comment being written. */
type LineNotes = { notes: GuideNote[]; isWriting: boolean }

interface Props {
  url: string
  /** The commit the pull request is at now, which review comments are on. */
  headSha: string
  excerpt: Excerpt
  notes: GuideNote[]
  /**
   * The file as the pull request has it now. Only with it can lines go to the
   * review, since a guide written for an earlier commit has other lines.
   */
  file: FileDiffMetadata | undefined
  /** Whether the review takes comments now, and on several lines. */
  review: { isRanged: boolean } | undefined
  onAddLines: (lines: Omit<LineComment, "id" | "place">) => void
}

type Draft = { range: SelectedLineRange; picked: Picked }

/**
 * A few lines of one hunk, as the diff shows them, with the guide's notes
 * under their lines. Picked lines go to the review or to the agent.
 */
export function GuideExcerpt({
  url,
  headSha,
  excerpt,
  notes,
  file,
  review,
  onAddLines,
}: Props) {
  const theme = useResolvedTheme()
  const colors = useThemeColors()
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the colors change
  const unsafeCSS = useMemo(() => diffThemeCSS(), [colors])
  const shown = useMemo(
    () => parsePatchFiles(excerpt.patch)[0]?.files[0],
    [excerpt.patch]
  )
  const lines = useMemo(() => (shown ? diffLines(shown) : []), [shown])
  const [draft, setDraft] = useState<Draft>()
  const text = useRef("")

  const annotations = useMemo(() => {
    const at = new Map<string, DiffLineAnnotation<LineNotes>>()
    const place = (
      side: DiffLineAnnotation<LineNotes>["side"],
      lineNumber: number
    ): LineNotes => {
      const key = `${side}:${lineNumber}`
      const known = at.get(key)
      if (known) return known.metadata
      const metadata: LineNotes = { notes: [], isWriting: false }
      at.set(key, { side, lineNumber, metadata })
      return metadata
    }
    for (const note of notes) {
      const side = note.side === "new" ? "additions" : "deletions"
      place(side, note.line).notes.push(note)
    }
    const last = draft && lines[draft.picked.end]
    if (last) {
      const { side, lineNumber } = anchorOf(last)
      place(side, lineNumber).isWriting = true
    }
    return [...at.values()]
  }, [notes, draft, lines])

  const field =
    review && file && draft && pageTakesPictures(url)
      ? `line:${url}:${excerpt.path}:${labelLines(lines, draft.picked)}`
      : undefined

  if (!shown) return null

  function begin(range: SelectedLineRange | null): void {
    if (!range || draft) return
    const picked = pickLines(lines, range)
    if (!picked) return
    text.current = ""
    setDraft({ range, picked })
  }

  function leaveDraft(): void {
    if (field) dropStrip(field)
    setDraft(undefined)
  }

  /** Quotes the lines, or all of them, in the composer of the chat. */
  function toAgent(said: string, picked: Picked = draft?.picked ?? whole()) {
    const inFile = draft && file && pickLines(diffLines(file), draft.range)
    onAddLines({
      path: excerpt.path,
      label: labelLines(lines, picked),
      quote: quoteLines(lines, picked),
      language: "diff",
      index: inFile ? inFile.start : 0,
      text: said,
    })
    leaveDraft()
  }

  function toReview(body: string): void {
    const picked = draft && file && pickLines(diffLines(file), draft.range)
    const anchor =
      file && picked && anchorComment(file, picked, review?.isRanged ?? true)
    if (!anchor) return
    addPending(url, {
      ...anchor,
      id: crypto.randomUUID(),
      body,
      commit: headSha,
    })
    // Its pictures went on with it.
    if (field) clearStrip(field)
    setDraft(undefined)
  }

  function whole(): Picked {
    return { start: 0, end: Math.max(lines.length - 1, 0) }
  }

  const canReview = Boolean(review && file)
  const range =
    excerpt.start === excerpt.end
      ? `${excerpt.side === "old" ? "−" : "+"}${excerpt.start}`
      : `${excerpt.side === "old" ? "−" : "+"}${excerpt.start}–${excerpt.end}`

  return (
    <figure className="overflow-hidden rounded-xl border border-border/70 bg-card">
      <figcaption className="flex h-9 items-center gap-2 border-b border-border/60 pr-1 pl-3 text-sm">
        <span
          className="min-w-0 shrink truncate font-mono text-xs"
          title={excerpt.path}
        >
          {excerpt.path}
        </span>
        <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
          {range}
        </span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {excerpt.caption}
        </span>
        <Button
          aria-label="Add these lines to the agent"
          className="text-muted-foreground"
          onClick={() => toAgent("", whole())}
          size="icon-sm"
          title="Add these lines to the agent"
          variant="ghost"
        >
          <MessageSquarePlus />
        </Button>
      </figcaption>
      <div
        style={
          {
            "--diffs-font-family": "var(--font-mono)",
            "--diffs-font-size": "12.5px",
            "--diffs-line-height": "20px",
          } as React.CSSProperties
        }
      >
        <FileDiff<LineNotes>
          fileDiff={shown}
          lineAnnotations={annotations}
          options={{
            theme: { light: "pierre-light", dark: "pierre-dark" },
            themeType: theme,
            diffStyle: "unified",
            disableFileHeader: true,
            diffIndicators: "bars",
            lineDiffType: "word-alt",
            overflow: "scroll",
            hunkSeparators: "simple",
            unsafeCSS,
            enableLineSelection: !draft,
            enableGutterUtility: !draft,
            onGutterUtilityClick: begin,
            onLineSelectionEnd: begin,
          }}
          renderAnnotation={({ metadata }) => (
            <div className="flex max-w-3xl flex-col gap-2 px-3 py-2">
              {metadata.notes.map((note) => (
                <aside
                  className="rounded-lg border-l-2 border-primary/40 bg-muted/50 px-3 py-2 font-sans text-sm"
                  key={`${note.line}:${note.title}`}
                >
                  <p className="font-medium">{note.title}</p>
                  {note.body && (
                    <p className="text-muted-foreground">{note.body}</p>
                  )}
                </aside>
              ))}
              {metadata.isWriting && draft && (
                <LineCommentEditor
                  label={`Comment on ${excerpt.path} ${labelLines(lines, draft.picked)}`}
                  onCancel={leaveDraft}
                  pictureField={field}
                  onSubmit={canReview ? toReview : toAgent}
                  other={
                    canReview
                      ? {
                          label: "Add to agent",
                          allowsEmpty: true,
                          onAction: toAgent,
                        }
                      : undefined
                  }
                  submitLabel={canReview ? "Add to review" : "Add to agent"}
                  text={text}
                />
              )}
            </div>
          )}
          selectedLines={draft?.range ?? null}
        />
      </div>
    </figure>
  )
}
