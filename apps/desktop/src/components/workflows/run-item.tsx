import { ListItem } from "@/components/workflows/list-item"
import { RunMark } from "@/components/workflows/run-mark"
import { StepProgress } from "@/components/workflows/step-progress"
import { useRunAsking } from "@/hooks/workflows/use-run-asking"
import { formatRelativeTime } from "@/lib/utils"
import { describeRun, readRunTitle } from "@/lib/workflows/describe"
import { needsPerson } from "@/lib/workflows/engine"
import { useWorkflowStore } from "@/lib/workflows/store"
import type { WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  isShown?: boolean
}

/** A run in a list: what it's about, where it is and how far it got. */
export function RunItem({ run, isShown = false }: Props) {
  const workflow = useWorkflowStore(({ workflows }) =>
    workflows.find(({ id }) => id === run.workflowId)
  )
  const isAsking = useRunAsking(run) !== undefined
  const { title } = readRunTitle(run, workflow)
  return (
    <ListItem
      age={formatRelativeTime(new Date(run.endedAt ?? run.startedAt))}
      end={<StepProgress run={run} />}
      isShown={isShown}
      line={
        <span
          className={
            isAsking || (needsPerson(run) && run.status !== "paused")
              ? "text-question"
              : run.status === "paused"
                ? "text-warning"
                : undefined
          }
        >
          {isAsking ? "Its agent needs your answer" : describeRun(run)}
        </span>
      }
      mark={<RunMark run={run} />}
      search={{ run: run.id }}
      title={title}
    />
  )
}
