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
  /** Whether it's listed with its workflow, whose name says nothing there. */
  isInWorkflow?: boolean
}

/** A run in a list: what it's about, where it is and how far it got. */
export function RunItem({ run, isInWorkflow = false }: Props) {
  const workflow = useWorkflowStore(({ workflows }) =>
    workflows.find(({ id }) => id === run.workflowId)
  )
  const isAsking = useRunAsking(run) !== undefined
  const { title, workflow: name } = readRunTitle(run, workflow)
  return (
    <ListItem
      age={formatRelativeTime(new Date(run.endedAt ?? run.startedAt))}
      end={<StepProgress run={run} />}
      line={
        <>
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
          {name && !isInWorkflow && ` · ${name}`}
        </>
      }
      mark={<RunMark run={run} />}
      target={{ runId: run.id }}
      title={title}
    />
  )
}
