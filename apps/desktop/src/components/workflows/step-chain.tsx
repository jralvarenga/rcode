import { StepKindIcon } from "@/components/workflows/step-kind-icon"
import type { WorkflowStep } from "@/models/workflow"

const MAX_SHOWN = 5

interface Props {
  steps: readonly WorkflowStep[]
}

/** Who does each step of a workflow, in order, at a glance. */
export function StepChain({ steps }: Props) {
  const rest = steps.length - MAX_SHOWN
  return (
    <span className="flex shrink-0 items-center gap-1 text-muted-foreground [&>*]:size-3.5">
      {steps.slice(0, MAX_SHOWN).map((step) => (
        <StepKindIcon key={step.id} step={step} />
      ))}
      {rest > 0 && (
        <span
          aria-hidden="true"
          className="flex w-auto! items-center font-mono text-xs"
        >
          +{rest}
        </span>
      )}
      <span className="sr-only">
        {steps.length} {steps.length === 1 ? "step" : "steps"}
      </span>
    </span>
  )
}
