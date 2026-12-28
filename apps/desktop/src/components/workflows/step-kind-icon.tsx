import { Hourglass, SquareTerminal, UserRound } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import type { WorkflowStep } from "@/models/workflow"

interface Props {
  step: WorkflowStep
}

const icons = {
  script: SquareTerminal,
  approval: UserRound,
  wait: Hourglass,
}

/** Who or what does a step. */
export function StepKindIcon({ step }: Props) {
  if (step.kind === "agent") return <AgentIcon agent={step.model.agent} />
  const Icon = icons[step.kind]
  return (
    <Icon
      aria-hidden="true"
      className="size-4 shrink-0 text-muted-foreground"
    />
  )
}
