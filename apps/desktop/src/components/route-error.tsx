import { Button } from "@repo/ui/components/button"
import type { ErrorComponentProps } from "@tanstack/react-router"

/** Shown when a page crashes; the rest of the window keeps working. */
export function RouteError({ reset }: ErrorComponentProps) {
  return (
    <div
      role="alert"
      className="flex min-h-0 flex-1 flex-col items-start gap-1 p-6"
    >
      <h1 className="text-xl font-medium">This page stopped working</h1>
      <p className="text-muted-foreground">
        Try it again, or go somewhere else from the sidebar.
      </p>
      <Button className="mt-4" onClick={reset} size="sm" variant="outline">
        Try again
      </Button>
    </div>
  )
}
