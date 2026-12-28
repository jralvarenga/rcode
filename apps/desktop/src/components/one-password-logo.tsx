import { cn } from "@repo/ui/lib/utils"

import onePassword from "@/assets/hosts/1password.svg"

interface Props {
  className?: string
}

/** 1Password's mark, in the current text color. */
export function OnePasswordLogo({ className }: Props) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat",
        className
      )}
      style={{ maskImage: `url("${onePassword}")` }}
    />
  )
}
