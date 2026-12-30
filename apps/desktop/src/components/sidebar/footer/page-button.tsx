import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"

import { FooterButton } from "@/components/sidebar/footer/footer-button"
import type { NavEntry } from "@/lib/sidebar-nav"

interface Props {
  entry: NavEntry
}

/** A page kept as an icon at the foot of the sidebar, in its own color. */
export function PageButton({ entry }: Props) {
  const { route, icon: Icon, iconClassName, hasPages } = entry
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={route.title}
        render={
          <FooterButton
            className="group/page aria-[current=page]:bg-sidebar-accent"
            render={
              <Link
                activeOptions={{ exact: !hasPages }}
                draggable={false}
                to={route.path}
              />
            }
          />
        }
      >
        <Icon
          className={cn(
            "opacity-85 transition-opacity duration-100 group-hover/page:opacity-100 group-aria-[current=page]/page:opacity-100 motion-reduce:transition-none",
            iconClassName
          )}
        />
      </TooltipTrigger>
      <TooltipContent side="top">{route.title}</TooltipContent>
    </Tooltip>
  )
}
