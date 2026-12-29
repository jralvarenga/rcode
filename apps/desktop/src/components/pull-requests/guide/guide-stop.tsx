import type { FileDiffMetadata } from "@pierre/diffs"
import { Eye, MessageCircleQuestion } from "lucide-react"

import { GuideExcerpt } from "@/components/pull-requests/guide/guide-excerpt"
import type { LineComment } from "@/models/line-comment"
import type { GuideAttention, GuideStop as Stop } from "@/models/review-guide"

const attentionLabels: Record<GuideAttention["kind"], string> = {
  tradeoff: "A tradeoff",
  contract: "A contract",
  product: "A product call",
  risk: "A risk taken",
  accessibility: "Accessibility",
}

interface Props {
  stop: Stop
  /** Its place in the tour, from 1. */
  number: number
  id: string
  url: string
  headSha: string
  /** The files as the pull request has them now, when the guide is current. */
  files: ReadonlyMap<string, FileDiffMetadata> | undefined
  review: { isRanged: boolean } | undefined
  onAddLines: (lines: Omit<LineComment, "id" | "place">) => void
}

/** One stop of the tour: what it does, where to look closely, and its code. */
export function GuideStop({
  stop,
  number,
  id,
  url,
  headSha,
  files,
  review,
  onAddLines,
}: Props) {
  const { attention } = stop
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex scroll-mt-4 flex-col gap-4"
      data-section={id}
      id={id}
    >
      <header className="flex flex-col gap-2">
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-sm text-muted-foreground tabular-nums">
            {String(number).padStart(2, "0")}
          </span>
          <h2 className="text-lg font-medium text-balance" id={`${id}-title`}>
            {stop.title}
          </h2>
        </div>
        {stop.summary && (
          <p className="text-sm leading-relaxed text-foreground/85">
            {stop.summary}
          </p>
        )}
      </header>

      {attention && (
        <div className="flex gap-3 rounded-lg border-l-2 border-warning bg-warning/8 px-3 py-2.5 text-sm">
          <Eye aria-hidden="true" className="mt-0.5 size-4 text-warning" />
          <p className="leading-relaxed">
            <span className="font-medium">
              Look closely: {attentionLabels[attention.kind]}.
            </span>{" "}
            {attention.note}
          </p>
        </div>
      )}

      {stop.excerpts.map((excerpt) => (
        <GuideExcerpt
          excerpt={excerpt}
          file={files?.get(excerpt.path)}
          headSha={headSha}
          key={`${excerpt.path}:${excerpt.side}:${excerpt.start}`}
          notes={stop.notes.filter(
            (note) =>
              note.path === excerpt.path &&
              note.side === excerpt.side &&
              note.line >= excerpt.start &&
              note.line <= excerpt.end
          )}
          onAddLines={onAddLines}
          review={review}
          url={url}
        />
      ))}

      {stop.files.length > 0 && (
        <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/70 text-sm">
          {stop.files.map((file) => (
            <li
              className="flex min-w-0 items-baseline gap-3 px-3 py-2"
              key={file.path}
            >
              <span
                className="min-w-0 shrink truncate font-mono text-xs"
                title={file.path}
              >
                {file.path}
              </span>
              {file.note && (
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {file.note}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {stop.questions.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
          {stop.questions.map((question) => (
            <li className="flex gap-2" key={question}>
              <MessageCircleQuestion
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              {question}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
