import { buttonVariants } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"

/** Shown for a path no page answers to. */
export function RouteNotFound() {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-start gap-1 p-6">
      <h1 className="text-xl font-medium">Page not found</h1>
      <p className="text-muted-foreground">Nothing in rcode lives here.</p>
      <Link
        to="/"
        className={buttonVariants({
          variant: "outline",
          size: "sm",
          className: "mt-4",
        })}
      >
        Start a new chat
      </Link>
    </div>
  )
}
