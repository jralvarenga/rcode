import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { ChevronDown } from "lucide-react"

import { IssueStateIcon } from "@/components/issues/issue-state-icon"
import { changeIssue } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import type { IssueDetail, IssueSummary } from "@/models/issue"

interface Props {
  issue: IssueSummary
  /** The states it can be moved to, once they're read. */
  detail: IssueDetail | undefined
}

/** Where it stands, which moves it when this account may. */
export function IssueStateMenu({ issue, detail }: Props) {
  const { term } = trackerWords(issue.tracker)
  const change = useMutation({
    mutationFn: (name: string) =>
      changeIssue(issue.url, { kind: "state", name }),
    meta: { errorTitle: `The ${term} wasn’t moved` },
  })
  const canChange = Boolean(detail?.permissions.state) && !change.isPending
  const look = cn(
    "flex h-6 shrink-0 items-center gap-1.5 rounded-full pr-2.5 pl-2 text-sm font-medium [&_svg]:text-current",
    issue.state.category === "open"
      ? "bg-success/10 text-success"
      : "bg-nav-prs/10 text-nav-prs"
  )
  const label = (
    <>
      {change.isPending ? (
        <Spinner className="size-3.5" />
      ) : (
        <IssueStateIcon state={issue.state} />
      )}
      {change.isPending ? change.variables : issue.state.name}
    </>
  )
  if (!detail?.permissions.state) return <span className={look}>{label}</span>
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`State: ${issue.state.name}. Change it`}
        className={cn(
          look,
          "outline-none hover:brightness-95 focus-visible:ring-3 focus-visible:ring-ring/50"
        )}
        disabled={!canChange}
        title="Change its state"
      >
        {label}
        <ChevronDown aria-hidden="true" className="size-3 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuRadioGroup
          onValueChange={(name: string) => {
            if (name !== issue.state.name) change.mutate(name)
          }}
          value={issue.state.name}
        >
          {detail.states.map((state) => (
            <DropdownMenuRadioItem key={state.name} value={state.name}>
              <IssueStateIcon state={state} />
              {state.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
