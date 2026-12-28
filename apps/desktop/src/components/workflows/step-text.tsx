import { splitPlaces } from "@/lib/workflows/definition"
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
            {piece.kind === "input"
              ? "What it’s started with"
              : `Result of “${steps.find(({ id }) => id === piece.stepId)?.title ?? piece.stepId}”`}
          </span>
        )
      )}
    </p>
  )
}
