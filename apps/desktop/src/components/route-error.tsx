import { Button } from "@repo/ui/components/button"
import { useRouter } from "@tanstack/react-router"

/** Shown in place of a page that crashes, or of the window if its layout does. */
export function RouteError() {
  const router = useRouter()
  return (
    <div
      role="alert"
      className="flex min-h-0 flex-1 flex-col items-start gap-1 p-6"
    >
      <h1 className="text-xl font-medium">This page stopped working</h1>
      <p className="text-muted-foreground">
        Try it again. If that doesn’t help, restart rcode.
      </p>
      <Button
        className="mt-4"
        onClick={() => void router.invalidate()}
        size="sm"
        variant="outline"
      >
        Try again
      </Button>
    </div>
  )
}
