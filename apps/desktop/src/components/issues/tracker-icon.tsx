import { cn } from "@repo/ui/lib/utils"

import clickup from "@/assets/trackers/clickup.svg"
import jira from "@/assets/trackers/jira.svg"
import linear from "@/assets/trackers/linear.svg"
import { HostIcon } from "@/components/host-icon"
import type { TrackerId } from "@/models/issue"

interface Props {
  tracker: TrackerId
  className?: string
}

/** A tracker's mark, in the current text color when it has a single one. */
export function TrackerIcon({ tracker, className }: Props) {
  if (tracker === "github" || tracker === "gitlab" || tracker === "azure") {
    return <HostIcon className={className} host={tracker} />
  }
  if (tracker === "linear") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat",
          className
        )}
        style={{ maskImage: `url("${linear}")` }}
      />
    )
  }
  return (
    <img
      alt=""
      className={cn("size-4 shrink-0 object-contain", className)}
      draggable={false}
      src={tracker === "jira" ? jira : clickup}
    />
  )
}
