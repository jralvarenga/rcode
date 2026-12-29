import { Button } from "@repo/ui/components/button"
import { Progress } from "@repo/ui/components/progress"
import { Unplug } from "lucide-react"

import { reloadTab } from "@/lib/browser/engine"
import type { BrowserTab, BrowserStatus as Status } from "@/lib/browser/store"
import { shortAddress } from "@/lib/browser/url"

interface Props {
  tab: BrowserTab
  status: Status
}

const REASONS: Record<string, string> = {
  "net::ERR_CONNECTION_REFUSED":
    "Nothing answers there. Is the server running?",
  "net::ERR_NAME_NOT_RESOLVED": "That address doesn’t exist.",
  "net::ERR_INTERNET_DISCONNECTED": "You’re offline.",
  "net::ERR_CONNECTION_TIMED_OUT": "It took too long to answer.",
}

/** What stands in for a page that isn't there: why, or how far it is. */
export function BrowserStatus({ tab, status }: Props) {
  const { id, url, page } = tab
  const failure = page?.failure ?? tab.failure
  if (failure) {
    return (
      <div
        className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center"
        role="status"
      >
        <Unplug aria-hidden="true" className="size-6 text-muted-foreground" />
        <div className="flex max-w-sm flex-col gap-1">
          <p className="font-medium break-words">
            {shortAddress(url) || "The browser"} isn’t available
          </p>
          <p className="text-sm break-words text-muted-foreground">
            {REASONS[failure] ?? failure}
          </p>
        </div>
        <Button
          onClick={() => {
            // It says why again when that fails too.
            reloadTab(id).catch(() => undefined)
          }}
          size="sm"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (tab.session) return null
  if (status.kind === "installing") {
    const { received, total } = status
    const percent = total > 0 ? Math.round((received / total) * 100) : 0
    return (
      <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center">
        <p className="font-medium">Downloading the browser</p>
        <Progress
          aria-label="Downloading the browser"
          className="w-56"
          value={percent}
        />
        <p className="text-sm text-muted-foreground tabular-nums">
          {percent}% of {Math.round(total / 1024 / 1024)} MB. Only this once.
        </p>
      </div>
    )
  }
  return (
    <p
      className="absolute inset-0 z-10 grid place-items-center bg-background text-sm text-muted-foreground"
      role="status"
    >
      Opening the page…
    </p>
  )
}
