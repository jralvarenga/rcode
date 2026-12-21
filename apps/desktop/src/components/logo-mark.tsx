import { cn } from "@repo/ui/lib/utils"
import type { ComponentProps } from "react"

/**
 * Placeholder rcode mark: a prompt chevron and a cursor block, drawn in
 * `currentColor` so it follows the theme.
 */
export function LogoMark({ className, ...props }: ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      role="img"
      aria-label="rcode"
      className={cn("size-4 shrink-0", className)}
      {...props}
    >
      <path
        d="M3 4.5 6.5 8 3 11.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        x="8.5"
        y="9.5"
        width="4.5"
        height="2"
        rx="0.5"
        fill="currentColor"
      />
    </svg>
  )
}
