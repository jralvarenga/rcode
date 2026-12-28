import { cn } from "@repo/ui/lib/utils"

import t3 from "@/assets/hosts/t3.svg"

interface Props {
  className?: string
}

/** T3 Code's mark, in the current text color. */
export function T3Logo({ className }: Props) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat",
        className
      )}
      style={{ maskImage: `url("${t3}")` }}
    />
  )
}
