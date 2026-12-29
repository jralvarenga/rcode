import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"
import { Workflow } from "lucide-react"

import { ListItem } from "@/components/workflows/list-item"
import { ListSection } from "@/components/workflows/list-section"
import { RunItem } from "@/components/workflows/run-item"
import { StepChain } from "@/components/workflows/step-chain"
import { WorkflowsEmpty } from "@/components/workflows/workflows-empty"
import { WorkflowsFailed } from "@/components/workflows/workflows-failed"
import { routes } from "@/lib/routes"
import { describeWorkflow, groupRuns } from "@/lib/workflows/describe"
import { useWorkflowStore } from "@/lib/workflows/store"
import type { WorkflowRun } from "@/models/workflow"

/** The rest are listed with their workflow. */
const MAX_RECENT = 10

/**
 * Every workflow and its runs, over the whole page: what needs the person
 * first, then what runs (FR-OR-8). Each one opens in a tab.
 */
export function WorkflowsPage() {
  const { workflows, runs, isLoaded, isFailed } = useWorkflowStore()
  const { waiting, active, ended } = groupRuns(runs)
  const isEmpty = workflows.length === 0 && runs.length === 0

  function listRuns(some: readonly WorkflowRun[]) {
    return some.map((run) => <RunItem key={run.id} run={run} />)
  }

  return (
    <main className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="mx-auto flex h-16 w-full max-w-5xl shrink-0 items-center px-6">
        <h1 className="px-1 text-lg font-medium">{routes.workflows.title}</h1>
      </header>
      {isFailed ? (
        <WorkflowsFailed />
      ) : isTauri() && !isLoaded ? (
        <PageSkeleton />
      ) : isEmpty ? (
        <WorkflowsEmpty />
      ) : (
        <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-9 px-6 pt-3 pb-12">
            <ListSection title="Needs you">{listRuns(waiting)}</ListSection>
            <ListSection title="In progress">{listRuns(active)}</ListSection>
            <ListSection title="Workflows">
              {workflows.map((workflow) => (
                <ListItem
                  end={<StepChain steps={workflow.steps} />}
                  key={workflow.id}
                  line={describeWorkflow(workflow)}
                  mark={<Workflow className="text-muted-foreground" />}
                  target={{ workflowId: workflow.id }}
                  title={workflow.title}
                />
              ))}
            </ListSection>
            <ListSection title="Recent runs">
              {listRuns(ended.slice(0, MAX_RECENT))}
            </ListSection>
          </div>
        </div>
      )}
    </main>
  )
}

function PageSkeleton() {
  return (
    <div
      aria-label="Reading your workflows"
      className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-6 pt-4"
      role="status"
    >
      <Skeleton className="mb-1 h-4 w-24" />
      {[0, 1, 2].map((row) => (
        <Skeleton className="h-15 rounded-xl" key={row} />
      ))}
    </div>
  )
}
