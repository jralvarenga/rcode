import { Skeleton } from "@repo/ui/components/skeleton"

interface Props {
  isIndexShown: boolean
}

/** The list's shape while the first tracker answers. */
export function IssuesSkeleton({ isIndexShown }: Props) {
  return (
    <div
      aria-label="Reading issues"
      className="flex gap-3 px-5 pt-3"
      role="status"
    >
      {isIndexShown ? (
        <div className="hidden w-52 shrink-0 flex-col gap-0.5 @[880px]:flex">
          {[60, 50, 35, 65, 28].map((width) => (
            <div className="flex h-9 items-center px-3" key={width}>
              <Skeleton className="h-4" style={{ width: `${width}%` }} />
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {[3, 2, 0, 0].map((rows, index) => (
          <div
            className="rounded-xl border bg-card px-4"
            // biome-ignore lint/suspicious/noArrayIndexKey: they never move
            key={index}
          >
            <div className="flex h-12 items-center">
              <Skeleton className="h-4 w-40" />
            </div>
            {Array.from({ length: rows }, (_, row) => (
              <div
                className="flex items-center gap-4 py-3"
                // biome-ignore lint/suspicious/noArrayIndexKey: they never move
                key={row}
              >
                <Skeleton className="size-4 rounded-full" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
                <Skeleton className="h-4 w-24" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
