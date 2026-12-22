import { cn } from "@repo/ui/lib/utils"

interface Props {
  className?: string
}

/** The dotted ring that turns while an agent works, in the `working` color. */
export function WorkingRing({ className }: Props) {
  return (
    <svg
      aria-hidden="true"
      className={cn(
        "size-4 animate-spin text-working [animation-duration:2.5s] motion-reduce:animate-none",
        className
      )}
      fill="none"
      viewBox="0 0 16 16"
    >
      <circle
        cx="8"
        cy="8"
        pathLength={11}
        r="6"
        stroke="currentColor"
        strokeDasharray="0 1"
        strokeLinecap="round"
        strokeWidth="1.7"
      />
    </svg>
  )
}
