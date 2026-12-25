import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
} from "@repo/ui/components/sidebar"
import { ChevronRight } from "lucide-react"
import type { ReactNode } from "react"

import { useCollapsed } from "@/hooks/use-collapsed"

interface Props {
  /** What remembers whether it's open. */
  id: string
  label: string
  /** How many it holds, for one that is usually closed. */
  count?: number
  /** Whether it's closed until someone opens it. */
  startsClosed?: boolean
  /** A control at the end of the header. */
  action?: ReactNode
  children: ReactNode
}

/**
 * Collapsible sidebar group with a quiet header.
 * The chevron turns to show the state.
 */
export function SidebarSection({
  id,
  label,
  count,
  startsClosed,
  action,
  children,
}: Props) {
  const collapsed = useCollapsed(id, startsClosed)
  return (
    <Collapsible {...collapsed} render={<SidebarGroup className="py-1" />}>
      <SidebarGroupLabel
        render={<CollapsibleTrigger />}
        className="group/section-trigger h-7 w-full gap-1 rounded-lg text-sm font-normal text-sidebar-foreground/70 transition-colors duration-100 hover:text-sidebar-foreground motion-reduce:transition-none [&>svg]:size-3.5"
      >
        {label}
        {count !== undefined && (
          <span className="font-mono text-xs tabular-nums">{count}</span>
        )}
        <ChevronRight
          aria-hidden="true"
          className="opacity-70 transition-[rotate,opacity] duration-250 ease-panel group-hover/section-trigger:opacity-100 group-data-open/section-trigger:rotate-90 motion-reduce:transition-none"
        />
      </SidebarGroupLabel>
      {/* Beside the header, since a button can't hold another. */}
      {action && <div className="absolute top-1.5 right-3">{action}</div>}
      <CollapsibleContent className="-mx-1 h-(--collapsible-panel-height) overflow-hidden px-1 transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <SidebarGroupContent>{children}</SidebarGroupContent>
      </CollapsibleContent>
    </Collapsible>
  )
}
