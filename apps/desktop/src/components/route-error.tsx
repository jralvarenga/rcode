import { Button } from "@repo/ui/components/button"
import { type ErrorComponentProps, useRouter } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { type PlugState, UnpluggedCat } from "@/components/mascot/unplugged-cat"
import { useErrorToast } from "@/hooks/use-error-toast"
import { errorMessage } from "@/lib/errors"

/** Long enough to see the plug go in before the page comes back. */
const PLUG_IN_MS = 600
/** A crash this soon after trying again is the same one. */
const SAME_CRASH_MS = 10_000

/** Outside of the page, which is drawn anew each time it's tried. */
let lastTry = Number.NEGATIVE_INFINITY

/**
 * Holds the place of a page that crashes.
 * The toaster is outside of the router, so the reason still shows.
 */
export function RouteError({ error }: ErrorComponentProps) {
  const router = useRouter()
  const [isAgain] = useState(() => Date.now() - lastTry < SAME_CRASH_MS)
  const [plug, setPlug] = useState<PlugState>("out")
  const isTrying = plug === "in"
  useErrorToast(
    errorMessage(error) || "It didn’t say why.",
    "This page stopped working"
  )

  useEffect(() => {
    if (!isTrying) return
    const timer = window.setTimeout(() => {
      lastTry = Date.now()
      void router.invalidate().finally(() => setPlug("out"))
    }, PLUG_IN_MS)
    return () => window.clearTimeout(timer)
  }, [isTrying, router])

  /** The plug leans in while the button is pointed at or focused. */
  function lean(next: PlugState): void {
    setPlug((current) => (current === "in" ? current : next))
  }

  return (
    <div className="flex min-h-0 flex-1 scroll-fade flex-col items-center overflow-y-auto p-6">
      <div className="my-auto flex animate-appear flex-col items-center text-center motion-reduce:animate-none">
        <UnpluggedCat plug={plug} />
        <div className="mt-8 flex flex-col gap-1.5" role="status">
          <h1 className="text-xl font-medium">
            {isAgain ? "The cat did it again" : "The cat pulled the plug"}
          </h1>
          <p className="max-w-sm text-balance text-muted-foreground">
            {isAgain
              ? "This page still won’t open. Restart rcode while the cat isn’t looking."
              : "This page isn’t available. Plug it back in to try again."}
          </p>
        </div>
        <Button
          aria-disabled={isTrying}
          className="mt-5"
          onBlur={() => lean("out")}
          onClick={() => setPlug("in")}
          onFocus={() => lean("near")}
          onPointerEnter={() => lean("near")}
          onPointerLeave={() => lean("out")}
        >
          {isTrying ? "Plugging in…" : "Try again"}
        </Button>
      </div>
    </div>
  )
}

/**
 * The same over the whole window, when its layout crashes. The layout's
 * background and the strip that drags the window went with it.
 */
export function WindowError(props: ErrorComponentProps) {
  return (
    <div className="flex h-svh flex-col bg-background">
      <div className="h-10 shrink-0" data-tauri-drag-region />
      <RouteError {...props} />
    </div>
  )
}
