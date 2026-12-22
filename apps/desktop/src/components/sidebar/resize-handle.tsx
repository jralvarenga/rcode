import { useSidebar } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { useLayoutEffect } from "react"

import type { SidebarResizeHandlers } from "@/hooks/use-sidebar-resize"
import { sidebarWidth } from "@/lib/sidebar-width"

interface Props {
  width: number
  handlers: SidebarResizeHandlers
}

/**
 * The edge between the sidebar and the workspace, to drag. It stays mounted
 * while the sidebar is hidden, so hiding it mid-drag still ends the drag.
 */
export function ResizeHandle({
  width,
  handlers: { endDrag, ...handlers },
}: Props) {
  const { open } = useSidebar()

  useLayoutEffect(() => {
    if (!open) endDrag()
  }, [open, endDrag])

  return (
    // biome-ignore lint/a11y/useSemanticElements: an `hr` can't be a control
    <div
      role="separator"
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemin={sidebarWidth.min}
      aria-valuemax={sidebarWidth.max}
      aria-valuenow={width}
      tabIndex={0}
      className={cn(
        "fixed inset-y-0 left-(--sidebar-width) z-30 hidden w-2 -translate-x-1/2 cursor-col-resize touch-none outline-hidden select-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-sidebar-border focus-visible:after:bg-sidebar-ring motion-reduce:after:transition-none md:block",
        !open && "invisible"
      )}
      {...handlers}
    />
  )
}
