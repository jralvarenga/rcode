import { T3Logo } from "@/components/t3-logo"

/** T3 Code's logo where an account's avatar goes, before there is one. */
export function T3Mark() {
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-full border bg-muted/60"
    >
      <T3Logo className="size-5" />
    </span>
  )
}
