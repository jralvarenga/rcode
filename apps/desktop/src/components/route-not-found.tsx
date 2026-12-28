import { buttonVariants } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"

import { CatMascot } from "@/components/mascot/cat-mascot"

/** Shown for a path no page answers to. */
export function RouteNotFound() {
  return (
    <div className="flex min-h-0 flex-1 scroll-fade flex-col items-center overflow-y-auto p-6">
      <div className="my-auto flex animate-appear flex-col items-center text-center motion-reduce:animate-none">
        <CatMascot animation="searching" size={128} />
        <div className="mt-4 flex flex-col gap-1.5">
          <h1 className="text-xl font-medium">Page not found</h1>
          <p className="max-w-sm text-balance text-muted-foreground">
            Nothing in rcode lives at this address.
          </p>
        </div>
        <Link
          to="/"
          className={buttonVariants({
            variant: "outline",
            size: "sm",
            className: "mt-5",
          })}
        >
          Start a new chat
        </Link>
      </div>
    </div>
  )
}
