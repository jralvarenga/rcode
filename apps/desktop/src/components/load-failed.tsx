import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import type { UseQueryResult } from "@tanstack/react-query"
import type { ReactNode } from "react"

import { showError } from "@/lib/errors"

interface Props {
  /** What isn't there, in neutral words. The toast has the reason. */
  children: ReactNode
  /** Titles the toast when trying again fails too. */
  title: string
  refetch: UseQueryResult["refetch"]
  className?: string
  /** Other ways out, after "Try again". */
  actions?: ReactNode
}

/** Holds the place of something that couldn't be read, with a way to retry. */
export function LoadFailed({
  children,
  title,
  refetch,
  className,
  actions,
}: Props) {
  async function retry(): Promise<void> {
    const { error } = await refetch()
    if (error) showError(error, title)
  }

  return (
    <div
      className={cn(
        "flex flex-col items-start gap-2 text-sm text-muted-foreground",
        className
      )}
    >
      <p role="status">{children}</p>
      <div className="flex gap-2">
        <Button onClick={() => void retry()} size="xs" variant="outline">
          Try again
        </Button>
        {actions}
      </div>
    </div>
  )
}
