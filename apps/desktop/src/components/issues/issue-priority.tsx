import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"

import { PriorityIcon } from "@/components/issues/priority-icon"
import { PriorityMenu } from "@/components/issues/priority-menu"
import { StatusGroup } from "@/components/pull-requests/status-group"
import { changeIssue } from "@/lib/issues/queries"
import { priorityName } from "@/lib/issues/trackers"
import type { IssueDetail } from "@/models/issue"

interface Props {
  issue: IssueDetail
}

/** How urgent it is, which a click changes when this account may. */
export function IssuePriority({ issue }: Props) {
  const { url, tracker, permissions } = issue
  const change = useMutation({
    mutationFn: (level: number | null) =>
      changeIssue(url, { kind: "priority", level }),
    meta: { errorTitle: "The priority wasn’t changed" },
  })
  const level = change.isPending ? change.variables : issue.priority
  return (
    <StatusGroup
      action={
        change.isPending ? (
          <span className="flex size-6 items-center justify-center">
            <Spinner />
          </span>
        ) : null
      }
      index={0}
      title="Priority"
    >
      {permissions.edit ? (
        <PriorityMenu
          className="-ml-2"
          isDisabled={change.isPending}
          level={level}
          onChange={change.mutate}
          tracker={tracker}
        />
      ) : (
        <p className="flex h-8 items-center gap-2">
          <PriorityIcon level={level} tracker={tracker} />
          {level === null ? "None" : priorityName(level, tracker)}
        </p>
      )}
    </StatusGroup>
  )
}
