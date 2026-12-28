import { StepKindIcon } from "@/components/workflows/step-kind-icon"
import { useProjectStore } from "@/lib/projects/store"
import { describeWait } from "@/lib/workflows/describe"
import type { WorkflowStep } from "@/models/workflow"

interface Props {
  step: WorkflowStep
}

const accessNames = {
  ask: "asks first",
  edits: "edits without asking",
  full: "full access",
}

/** What a step does, in full, so nothing an agent saved is out of sight. */
export function StepDetails({ step }: Props) {
  const script = useProjectStore(({ projects }) =>
    step.kind === "script"
      ? projects
          .find(({ id }) => id === step.projectId)
          ?.scripts?.find(({ id }) => id === step.scriptId)
      : undefined
  )
  const retries =
    "retries" in step && step.retries > 0
      ? ` · tries again ${step.retries === 1 ? "once" : `up to ${step.retries} times`}`
      : ""
  const detail =
    step.kind === "agent"
      ? `${step.model.name} · ${accessNames[step.access]}${retries}`
      : step.kind === "script"
        ? `Script${retries}`
        : step.kind === "approval"
          ? "Waits for your approval"
          : describeWait(step.minutes)
  const text =
    step.kind === "agent"
      ? step.prompt
      : step.kind === "approval"
        ? step.message
        : undefined
  return (
    <li className="flex gap-3">
      <span className="flex h-6 items-center">
        <StepKindIcon step={step} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="leading-6 wrap-anywhere">{step.title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
        {step.kind === "script" && (
          <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
            {script?.command ?? "This script is no longer in the project."}
          </p>
        )}
        {text && (
          <p className="mt-1.5 max-h-40 scroll-fade overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
            {text}
          </p>
        )}
      </div>
    </li>
  )
}
