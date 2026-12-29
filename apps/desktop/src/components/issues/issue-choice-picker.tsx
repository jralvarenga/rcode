import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import {
  type Choice,
  ChoicePopover,
} from "@/components/pull-requests/choice-popover"
import { useIssueAccountOf } from "@/hooks/issues/use-issue-accounts"
import { issueAccountKey } from "@/lib/issues/accounts"
import { changeIssue, issueChoicesOptions } from "@/lib/issues/queries"
import { trackerName } from "@/lib/issues/trackers"
import type { IssueChange, IssueChoices, IssueDetail } from "@/models/issue"

interface Props {
  issue: IssueDetail
  /** What the plus does: "Add a label". */
  label: string
  /** Turns what the tracker has into the choices of this picker. */
  choices: (from: IssueChoices) => Choice[]
  toChange: (id: string, add: boolean) => IssueChange
}

/** Chooses the labels and people of an issue, on its tracker. */
export function IssueChoicePicker({ issue, label, choices, toChange }: Props) {
  const [isOpen, setOpen] = useState(false)
  const { account } = useIssueAccountOf(issue.url)
  const { data, isPending, refetch } = useQuery({
    ...issueChoicesOptions(issue.url, account && issueAccountKey(account)),
    enabled: isOpen && Boolean(account),
    meta: { errorTitle: "Couldn’t read the choices" },
  })
  return (
    <ChoicePopover
      choices={data && choices(data)}
      from={trackerName(issue.tracker)}
      isOpen={isOpen}
      isPending={isPending}
      label={label}
      onOpenChange={setOpen}
      onPick={({ id, isOn }) => changeIssue(issue.url, toChange(id, !isOn))}
      refetch={refetch}
    />
  )
}
