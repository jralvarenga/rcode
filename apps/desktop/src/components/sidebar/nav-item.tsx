import { SidebarMenuButton, SidebarMenuItem } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import type { LucideIcon } from "lucide-react"

import { useNavigationHistory } from "@/contexts/navigation-history"

interface Props {
  path: string
  label: string
  icon: LucideIcon
  iconClassName?: string
  quiet?: boolean
}

/**
 * Sidebar row that navigates to a route and shows the active pill while that
 * route is current. `quiet` dims it for secondary actions like "Start a chat".
 */
export function NavItem({
  path,
  label,
  icon: Icon,
  iconClassName,
  quiet = false,
}: Props) {
  const { current, push } = useNavigationHistory()
  const isActive = current === path

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        aria-current={isActive ? "page" : undefined}
        onClick={() => push(path)}
        className={cn(
          "group/nav-item rounded-lg transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none data-active:bg-sidebar-accent data-active:hover:bg-sidebar-accent",
          iconClassName
            ? "text-sidebar-foreground/85"
            : cn(
                "hover:[&_svg]:text-sidebar-accent-foreground data-active:[&_svg]:text-sidebar-accent-foreground",
                quiet
                  ? "text-sidebar-foreground/70 [&_svg]:text-sidebar-foreground/55"
                  : "text-sidebar-foreground/85 [&_svg]:text-sidebar-foreground/60"
              )
        )}
      >
        <Icon
          className={cn(
            iconClassName &&
              "opacity-85 transition-opacity duration-100 group-hover/nav-item:opacity-100 group-data-active/nav-item:opacity-100 motion-reduce:transition-none",
            iconClassName
          )}
        />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
