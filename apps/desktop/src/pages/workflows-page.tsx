import { Skeleton } from "@repo/ui/components/skeleton"
import { getRouteApi } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"

import { LoadFailed } from "@/components/load-failed"
import { RunRow } from "@/components/workflows/run-row"
import { WorkflowRow } from "@/components/workflows/workflow-row"
import { WorkflowSection } from "@/components/workflows/workflow-section"
import { WorkflowsEmpty } from "@/components/workflows/workflows-empty"
import { routes } from "@/lib/routes"
import { groupRuns } from "@/lib/workflows/describe"
import { retryWorkflows } from "@/lib/workflows/runner"
import { useWorkflowStore } from "@/lib/workflows/store"
import type { WorkflowRun } from "@/models/workflow"

const route = getRouteApi("/workflows")

/** Every workflow and its runs, what waits for the person first (FR-OR-8). */
export function WorkflowsPage() {
  const { run: chosen } = route.useSearch()
  const { workflows, runs, isLoaded, isFailed } = useWorkflowStore()
  const { waiting, active, ended } = groupRuns(runs)

  /** Lists some runs, with the one a link points at open. */
  function listRuns(some: readonly WorkflowRun[]) {
    return some.map((run) => (
      <RunRow isChosen={run.id === chosen} key={run.id} run={run} />
    ))
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <header className="mx-auto flex h-16 w-full max-w-3xl shrink-0 items-center px-6">
        <h1 className="px-1 text-lg font-medium">{routes.workflows.title}</h1>
      </header>
      {isFailed ? (
        <div className="mx-auto w-full max-w-3xl px-7 py-4">
          <LoadFailed
            refetch={retryWorkflows}
            title="Couldn’t read your workflows"
          >
            Your workflows aren’t available right now, and none will run.
          </LoadFailed>
        </div>
      ) : isTauri() && !isLoaded ? (
        <div
          aria-label="Reading your workflows"
          className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 pt-4"
          role="status"
        >
          <Skeleton className="h-15 rounded-xl" />
          <Skeleton className="h-15 rounded-xl" />
        </div>
      ) : workflows.length === 0 ? (
        <WorkflowsEmpty />
      ) : (
        <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-9 px-6 pt-3 pb-12">
            <WorkflowSection count={waiting.length} title="Needs you">
              {listRuns(waiting)}
            </WorkflowSection>
            <WorkflowSection count={active.length} title="In progress">
              {listRuns(active)}
            </WorkflowSection>
            <WorkflowSection count={workflows.length} title="Your workflows">
              {workflows.map((workflow) => (
                <WorkflowRow key={workflow.id} workflow={workflow} />
              ))}
            </WorkflowSection>
            <WorkflowSection count={ended.length} title="Recent runs">
              {listRuns(ended)}
            </WorkflowSection>
          </div>
        </div>
      )}
    </main>
  )
}
