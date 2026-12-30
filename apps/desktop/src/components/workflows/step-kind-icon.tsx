import { cn } from "@repo/ui/lib/utils"
import { Code, Hourglass, SquareTerminal, UserRound } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import type { WorkflowStep } from "@/models/workflow"

interface Props {
  step: WorkflowStep
  className?: string
}

const icons = {
  script: SquareTerminal,
  checkpoint: Code,
  approval: UserRound,
  wait: Hourglass,
}

/** Who or what does a step. */
export function StepKindIcon({ step, className }: Props) {
  if (step.kind === "agent") {
    return <AgentIcon agent={step.model.agent} className={className} />
  }
  const Icon = icons[step.kind]
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
    />
  )
}
