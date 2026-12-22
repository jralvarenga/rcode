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
  children: ReactNode
}

/**
 * Quiet icon button for the topbar, with a tooltip that names the action
 * and shows its keyboard shortcut.
 */
export function TopbarAction({
  label,
  shortcut,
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
            size="icon-sm"
            aria-label={label}
            className={cn(
              "text-muted-foreground hover:text-foreground",
              className
            )}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  )
}
