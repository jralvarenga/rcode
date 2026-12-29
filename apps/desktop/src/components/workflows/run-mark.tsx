import {
  CircleCheck,
  CircleDashed,
  CirclePause,
  CircleSlash,
  Hourglass,
  UserRound,
} from "lucide-react"

import { WorkingRing } from "@/components/working-ring"
import { currentStep, needsPerson } from "@/lib/workflows/engine"
import type { WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
}

/** A run's state as an icon. The line beside it says the same in words. */
export function RunMark({ run }: Props) {
  const { status } = run
  if (status === "paused") return <CirclePause className="text-warning" />
  if (needsPerson(run)) return <UserRound className="text-question" />
  if (status === "completed") return <CircleCheck className="text-success" />
  if (status === "queued") {
    return <CircleDashed className="text-muted-foreground" />
  }
  if (status === "running") {
    return currentStep(run)?.state.status === "running" ? (
      <WorkingRing />
    ) : (
      <Hourglass className="text-muted-foreground" />
    )
  }
  return <CircleSlash className="text-muted-foreground" />
}
