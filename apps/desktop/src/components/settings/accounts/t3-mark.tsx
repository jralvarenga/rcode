import { T3Logo } from "@/components/t3-logo"

interface Props {
  /** Whether a sign-in is under way. */
  isWaiting?: boolean
}

/** T3 Code's logo where an account's avatar goes, before there is one. */
export function T3Mark({ isWaiting = false }: Props) {
  return (
    <span
      aria-hidden="true"
      className="relative flex size-10 shrink-0 items-center justify-center rounded-full border bg-muted/60"
    >
      <T3Logo className="size-5" />
      {isWaiting && (
        <span className="absolute -inset-px rounded-full border-2 border-transparent border-t-foreground motion-safe:animate-spin" />
      )}
    </span>
  )
}
