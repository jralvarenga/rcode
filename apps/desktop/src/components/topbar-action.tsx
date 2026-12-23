import { Button } from "@repo/ui/components/button"
import { Kbd } from "@repo/ui/components/kbd"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import type { ComponentProps, ReactNode } from "react"

interface Props
  extends Omit<
    ComponentProps<typeof Button>,
    "aria-label" | "children" | "variant" | "size"
  > {
  label: string
  shortcut?: string
  /** Shows the label beside the icon, for the action used most. */
  isLabeled?: boolean
  children: ReactNode
}

/**
 * Quiet icon button for the topbar, with a tooltip that names the action
 * and shows its keyboard shortcut. A labeled one says its name beside the
 * icon, so its tooltip only has the shortcut.
 */
export function TopbarAction({
  label,
  shortcut,
  isLabeled = false,
  className,
  children,
  ...props
}: Props) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size={isLabeled ? "sm" : "icon-sm"}
            aria-label={isLabeled ? undefined : label}
            className={cn(
              "text-muted-foreground hover:text-foreground",
              className
            )}
            {...props}
          />
        }
      >
        {children}
        {isLabeled && label}
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {isLabeled ? null : label}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  )
}
