import { Skeleton } from "@repo/ui/components/skeleton"

interface Props {
  name: string
}

/** A connection's panel while its CLI is being checked. */
export function PanelSkeleton({ name }: Props) {
  return (
    <section aria-busy="true" aria-label={name} className="flex flex-col gap-5">
      <p role="status" className="sr-only">
        Checking {name}…
      </p>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="flex items-center gap-4 py-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-44" />
        </div>
      </div>
    </section>
  )
}
