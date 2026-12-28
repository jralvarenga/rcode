import { StepKindIcon } from "@/components/workflows/step-kind-icon"
import { StepText } from "@/components/workflows/step-text"
import { TrackStep } from "@/components/workflows/track-step"
import { useStepScript } from "@/hooks/workflows/use-step-script"
import { describeWait } from "@/lib/workflows/describe"
import type { WorkflowStep } from "@/models/workflow"

interface Props {
  step: WorkflowStep
  steps: readonly WorkflowStep[]
}

const accessNames = {
  ask: "Asks first",
  edits: "Edits without asking",
  full: "Full access",
}

/** What a step does, in full, so nothing an agent saved is out of sight. */
export function StepDetails({ step, steps }: Props) {
  const script = useStepScript(step)
  const text =
    step.kind === "agent"
      ? step.prompt
      : step.kind === "approval"
        ? step.message
        : undefined
  return (
    <TrackStep
      end={
        <>
          {step.kind === "agent" && (
            <>
              <span>{step.model.name}</span>
              <span className={step.access === "full" ? "text-warning" : ""}>
                {accessNames[step.access]}
              </span>
            </>
          )}
          {step.kind === "approval" && <span>Waits for you</span>}
          {step.kind === "wait" && <span>{describeWait(step.minutes)}</span>}
          {"retries" in step && step.retries > 0 && (
            <span>
              {step.retries === 1 ? "Retries once" : `Retries ${step.retries}×`}
            </span>
          )}
        </>
      }
      mark={<StepKindIcon className="size-3.5" step={step} />}
      title={step.title}
      tone="plain"
    >
      {step.kind === "script" && (
        <p className="font-mono text-xs leading-5 wrap-anywhere text-muted-foreground">
          {script?.command ?? "This script is no longer in the project."}
        </p>
      )}
      {text && (
        <div
          className="max-h-48 scroll-fade overflow-y-auto rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
          tabIndex={0}
        >
          <StepText steps={steps} text={text} />
        </div>
      )}
    </TrackStep>
  )
}
