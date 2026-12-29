import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import type { ComponentProps } from "react"

/**
 * The look shared by the icon buttons at the foot of the sidebar. They get
 * narrower only when a narrow sidebar has no room for them all.
 */
export function FooterButton({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "size" | "variant">) {
  return (
    <Button
      className={cn(
        "relative size-8 min-w-6 shrink rounded-lg text-sidebar-foreground/60 transition-colors duration-100 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent/60 aria-expanded:text-sidebar-accent-foreground motion-reduce:transition-none",
        className
      )}
      size="icon"
      variant="ghost"
      {...props}
    />
  )
}
