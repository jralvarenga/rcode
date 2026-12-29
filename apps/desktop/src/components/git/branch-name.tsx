import { GitBranch } from "lucide-react"

/** A branch, in the dialog's bar. */
export function BranchName({ name }: { name: string }) {
  return (
    <span className="flex h-6 min-w-0 items-center gap-1.5 rounded-md bg-muted px-2 text-xs">
      <GitBranch
        aria-hidden="true"
        className="size-3 shrink-0 text-muted-foreground"
      />
      <span className="truncate font-mono" title={name}>
        {name}
      </span>
    </span>
  )
}
