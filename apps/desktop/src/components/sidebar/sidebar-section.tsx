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

interface Props {
  label: string
  children: ReactNode
}

/**
 * Collapsible sidebar group with a quiet header. Starts open; the chevron
 * turns to show the state.
 */
export function SidebarSection({ label, children }: Props) {
  return (
    <Collapsible defaultOpen render={<SidebarGroup className="py-1" />}>
      <SidebarGroupLabel
        render={<CollapsibleTrigger />}
        className="group/section-trigger h-7 w-full gap-1 rounded-lg text-sm font-normal text-sidebar-foreground/70 transition-colors duration-100 hover:text-sidebar-foreground motion-reduce:transition-none [&>svg]:size-3.5"
      >
        {label}
        <ChevronRight
          aria-hidden="true"
          className="opacity-0 transition-[rotate,opacity] duration-250 ease-panel group-hover/section-trigger:opacity-100 group-focus-visible/section-trigger:opacity-100 group-data-open/section-trigger:rotate-90 group-data-closed/section-trigger:opacity-100 motion-reduce:transition-none"
        />
      </SidebarGroupLabel>
      <CollapsibleContent className="-mx-1 h-(--collapsible-panel-height) overflow-hidden px-1 transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <SidebarGroupContent>{children}</SidebarGroupContent>
      </CollapsibleContent>
    </Collapsible>
  )
}
