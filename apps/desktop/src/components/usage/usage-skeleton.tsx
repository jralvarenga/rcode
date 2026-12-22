import { Skeleton } from "@repo/ui/components/skeleton"

/** Holds the overview layout while the transcript scan runs. */
export function UsageSkeleton() {
  return (
    <div
      aria-label="Reading usage"
      aria-busy="true"
      className="flex flex-col gap-6"
      role="status"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-6">
        <div className="flex flex-col gap-4">
          <Skeleton className="h-10 w-32" />
          <Skeleton className="h-4 w-28" />
          <Skeleton className="mt-2 h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
        <Skeleton className="h-48 w-full" />
      </div>
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  )
}
