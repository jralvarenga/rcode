import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { getRouteApi } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"

import { LoadFailed } from "@/components/load-failed"
import { RunView } from "@/components/workflows/run-view"
import { WorkflowList } from "@/components/workflows/workflow-list"
import { WorkflowView } from "@/components/workflows/workflow-view"
import { WorkflowsEmpty } from "@/components/workflows/workflows-empty"
import { useShown } from "@/hooks/workflows/use-shown"
import { routes } from "@/lib/routes"
import { retryWorkflows } from "@/lib/workflows/runner"
import { useWorkflowStore } from "@/lib/workflows/store"

const route = getRouteApi("/workflows")

/**
 * Every workflow and its runs in a list, with one of them beside it (FR-OR-8).
 * Without room for both, the list gives way to the one that was chosen.
 */
export function WorkflowsPage() {
  const chosen = route.useSearch()
  const { workflows, runs, isLoaded, isFailed } = useWorkflowStore()
  const shown = useShown(chosen)
  const shownId = shown?.kind === "run" ? shown.run.id : shown?.workflow.id

  if (isFailed) {
    return (
      <main className="px-5 py-3">
        <h1 className="mb-4 text-lg font-medium">{routes.workflows.title}</h1>
        <LoadFailed
          refetch={retryWorkflows}
          title="Couldn’t read your workflows"
        >
          Your workflows aren’t available right now, and none will run.
        </LoadFailed>
      </main>
    )
  }
  const isLoading = isTauri() && !isLoaded
  if (!isLoading && !shown) {
    return (
      <main className="flex min-h-0 flex-1 flex-col">
        <h1 className="sr-only">{routes.workflows.title}</h1>
        <WorkflowsEmpty />
      </main>
    )
  }
  return (
    <main className="@container flex min-h-0 min-w-0 flex-1">
      <div
        className={cn(
          "min-h-0 w-full shrink-0 flex-col @[820px]:flex @[820px]:w-76 @[820px]:border-r",
          shown?.isChosen ? "hidden" : "flex"
        )}
      >
        <h1 className="flex h-14 shrink-0 items-center px-5 text-lg font-medium">
          {routes.workflows.title}
        </h1>
        <div className="no-scrollbar min-h-0 flex-1 scroll-fade overflow-y-auto px-2.5 pb-6">
          {isLoading ? (
            <ListSkeleton />
          ) : (
            <WorkflowList runs={runs} shownId={shownId} workflows={workflows} />
          )}
        </div>
      </div>
      {shown && (
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 animate-appear flex-col motion-reduce:animate-none @[820px]:flex",
            shown.isChosen ? "flex" : "hidden"
          )}
          key={shownId}
        >
          {shown.kind === "run" ? (
            <RunView run={shown.run} />
          ) : (
            <WorkflowView workflow={shown.workflow} />
          )}
        </div>
      )}
    </main>
  )
}

function ListSkeleton() {
  return (
    <div
      aria-label="Reading your workflows"
      className="flex flex-col gap-4 px-2.5 pt-2"
      role="status"
    >
      {[70, 50, 60].map((width) => (
        <div className="flex flex-col gap-2" key={width}>
          <Skeleton className="h-4" style={{ width: `${width}%` }} />
          <Skeleton className="h-3 w-2/5" />
        </div>
      ))}
    </div>
  )
}
