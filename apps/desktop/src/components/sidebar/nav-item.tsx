import { SidebarMenuButton, SidebarMenuItem } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { Link, type LinkProps, useMatchRoute } from "@tanstack/react-router"
import type { LucideIcon } from "lucide-react"
import type { MouseEvent, ReactNode } from "react"

interface Props {
  link: Pick<LinkProps, "to" | "params">
  label: string
  icon: LucideIcon
  /** Shown instead of the icon, in its own colors. */
  glyph?: ReactNode
  iconClassName?: string
  quiet?: boolean
  /** Whether the pages under it make it current too. */
  hasPages?: boolean
  className?: string
  active?: boolean
  /** Shown at the row's end. */
  trailing?: ReactNode
  onClick?: (event: MouseEvent) => void
  onDoubleClick?: () => void
}

/** A sidebar row that goes to a page. */
export function NavItem(props: Props) {
  return (
    <SidebarMenuItem>
      <NavButton {...props} />
    </SidebarMenuItem>
  )
}

/**
 * Sidebar link that navigates to a route and shows the active pill while that
 * route is current. `quiet` dims it for secondary actions like "New project".
 */
export function NavButton({
  link,
  label,
  icon: Icon,
  glyph,
  iconClassName,
  quiet = false,
  hasPages = false,
  className,
  active,
  trailing,
  onClick,
  onDoubleClick,
}: Props) {
  const isActive = Boolean(useMatchRoute()({ ...link, fuzzy: hasPages }))

  return (
    <SidebarMenuButton
      isActive={isActive || active}
      render={
        <Link
          {...link}
          activeOptions={{ exact: !hasPages }}
          draggable={false}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
        />
      }
      className={cn(
        "group/nav-item rounded-lg transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none data-active:bg-sidebar-accent data-active:hover:bg-sidebar-accent",
        iconClassName || glyph
          ? "text-sidebar-foreground/85"
          : cn(
              "hover:[&_svg]:text-sidebar-accent-foreground data-active:[&_svg]:text-sidebar-accent-foreground",
              quiet
                ? "text-sidebar-foreground/70 [&_svg]:text-sidebar-foreground/55"
                : "text-sidebar-foreground/85 [&_svg]:text-sidebar-foreground/60"
            ),
        className
      )}
    >
      {glyph ?? (
        <Icon
          className={cn(
            iconClassName &&
              "opacity-85 transition-opacity duration-100 group-hover/nav-item:opacity-100 group-data-active/nav-item:opacity-100 motion-reduce:transition-none",
            iconClassName
          )}
        />
      )}
      <span>{label}</span>
      {trailing}
    </SidebarMenuButton>
  )
}
