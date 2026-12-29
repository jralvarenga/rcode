import { cn } from "@repo/ui/lib/utils"
import { Globe, LoaderCircle } from "lucide-react"

import type { BrowserTab } from "@/lib/browser/store"

interface Props {
  tab: BrowserTab | undefined
  className?: string
}

/** A page's own icon, or a globe until it has one. */
export function PageIcon({ tab, className }: Props) {
  const look = cn("size-3.5 shrink-0", className)
  const page = tab?.page
  if (page?.isLoading) {
    return (
      <LoaderCircle
        aria-label="Loading"
        className={cn(look, "motion-safe:animate-spin")}
      />
    )
  }
  if (page?.icon) {
    return (
      <img
        alt=""
        className={cn(look, "rounded-xs")}
        draggable={false}
        src={page.icon}
      />
    )
  }
  return <Globe aria-hidden="true" className={cn(look, "text-nav-projects")} />
}
