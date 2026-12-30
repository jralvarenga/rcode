import { Skeleton } from "@repo/ui/components/skeleton"

/** Holds the place of a kept guide while it's read. */
export function GuideSkeleton() {
  return (
    <div
      aria-label="Reading the guide"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 pt-6"
      role="status"
    >
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-7 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  )
}
