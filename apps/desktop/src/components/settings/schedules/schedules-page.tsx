import { Skeleton } from "@repo/ui/components/skeleton"

import { LoadFailed } from "@/components/load-failed"
import { ScheduledTaskRow } from "@/components/settings/schedules/scheduled-task-row"
import { retrySchedules, useScheduleStore } from "@/lib/orchestration/schedules"

/** Every scheduled task, the next one to run first (FR-OR-7). */
export function SchedulesPage() {
  const tasks = useScheduleStore((state) => state.tasks)
  const isLoaded = useScheduleStore((state) => state.isLoaded)
  const isFailed = useScheduleStore((state) => state.isFailed)

  if (isFailed) {
    return (
      <LoadFailed
        refetch={retrySchedules}
        title="Couldn’t read your scheduled tasks"
      >
        Your scheduled tasks aren’t available right now, and none will run.
      </LoadFailed>
    )
  }
  if (!isLoaded) return <Skeleton className="h-16 rounded-xl" />
  if (!tasks.length) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Nothing scheduled. Ask an agent, like “Every weekday at 9:00, check the
        open pull requests and tell me what needs me.”
      </p>
    )
  }
  return (
    <ul className="divide-y">
      {tasks
        .toSorted(
          (a, b) =>
            (a.nextRunAt ?? Number.POSITIVE_INFINITY) -
              (b.nextRunAt ?? Number.POSITIVE_INFINITY) ||
            a.createdAt - b.createdAt
        )
        .map((task) => (
          <ScheduledTaskRow key={task.id} task={task} />
        ))}
    </ul>
  )
}
