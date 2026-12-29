import { cn } from "@repo/ui/lib/utils"
import type { ComponentProps } from "react"

/** The first line of what is being written, without a box around it. */
export function TitleField({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      autoComplete="off"
      className={cn(
        "w-full min-w-0 bg-transparent font-heading text-xl font-medium outline-none placeholder:text-muted-foreground/60",
        className
      )}
      data-compose-title
      type="text"
      {...props}
    />
  )
}
