import { splitPlaces, type TextPiece } from "@/lib/workflows/definition"
import type { WorkflowStep } from "@/models/workflow"

interface Props {
  text: string
  /** All the steps, to name the ones it brings results in from. */
  steps: readonly WorkflowStep[]
}

/** A step's text as its author wrote it, with what is filled in as chips. */
export function StepText({ text, steps }: Props) {
  return (
    <p className="text-sm leading-6 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
      {splitPlaces(text).map((piece, index) =>
        piece.kind === "text" ? (
          piece.text
        ) : (
          <span
            className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-foreground"
            // biome-ignore lint/suspicious/noArrayIndexKey: the text is fixed
            key={index}
            title={piece.text}
          >
            {describePiece(piece, steps)}
          </span>
        )
      )}
    </p>
  )
}

/** What a place brings in, in words. */
function describePiece(
  piece: Exclude<TextPiece, { kind: "text" }>,
  steps: readonly WorkflowStep[]
): string {
  switch (piece.kind) {
    case "input":
      return "What it’s started with"
    case "request":
      return `From the request: ${piece.place}`
    case "step":
      return `Result of “${steps.find(({ id }) => id === piece.stepId)?.title ?? piece.stepId}”`
  }
}
