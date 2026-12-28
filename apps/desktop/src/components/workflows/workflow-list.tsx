import type { ReactNode } from "react"

import { ListItem } from "@/components/workflows/list-item"
import { RunItem } from "@/components/workflows/run-item"
import { StepChain } from "@/components/workflows/step-chain"
import { describeWorkflow, groupRuns } from "@/lib/workflows/describe"
import type { Workflow, WorkflowRun } from "@/models/workflow"

/** The rest are listed with their workflow. */
const MAX_RECENT = 10

interface Props {
  workflows: Workflow[]
  runs: WorkflowRun[]
  /** The run or workflow beside the list. */
  shownId: string | undefined
}

/** What needs the person first, then what runs, and every workflow. */
export function WorkflowList({ workflows, runs, shownId }: Props) {
  const { waiting, active, ended } = groupRuns(runs)

  function listRuns(some: readonly WorkflowRun[]): ReactNode[] {
    return some.map((run) => (
      <RunItem isShown={run.id === shownId} key={run.id} run={run} />
    ))
  }

  return (
    <nav aria-label="Workflows and runs" className="flex flex-col gap-6">
      <Group title="Needs you">{listRuns(waiting)}</Group>
      <Group title="In progress">{listRuns(active)}</Group>
      <Group title="Workflows">
        {workflows.map((workflow) => (
          <ListItem
            end={<StepChain steps={workflow.steps} />}
            isShown={workflow.id === shownId}
            key={workflow.id}
            line={describeWorkflow(workflow)}
            search={{ workflow: workflow.id }}
            title={workflow.title}
          />
        ))}
      </Group>
      <Group title="Recent runs">{listRuns(ended.slice(0, MAX_RECENT))}</Group>
    </nav>
  )
}

function Group({ title, children }: { title: string; children: ReactNode[] }) {
  if (!children.length) return null
  return (
    <section aria-label={title}>
      <h2 className="flex h-7 items-center px-2.5 text-xs text-muted-foreground">
        {title}
      </h2>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  )
}
