import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import {
  type Choice,
  ChoicePopover,
} from "@/components/pull-requests/choice-popover"
import { useAccountOf } from "@/hooks/pull-requests/use-pull-request-inbox"
import { hostName, hostOf } from "@/lib/pull-requests/hosts"
import {
  changePullRequest,
  pullRequestChoicesOptions,
} from "@/lib/pull-requests/queries"
import type {
  PullRequestChange,
  PullRequestChoices,
} from "@/models/pull-request"

interface Props {
  url: string
  /** What the plus does: "Add a label". */
  label: string
  /** Turns what the repository has into the choices of this picker. */
  choices: (from: PullRequestChoices) => Choice[]
  toChange: (id: string, add: boolean) => PullRequestChange
}

/** Chooses the labels and people of a pull request, on its host. */
export function ChoicePicker({ url, label, choices, toChange }: Props) {
  const [isOpen, setOpen] = useState(false)
  const account = useAccountOf(url).account?.key
  const { data, isPending, refetch } = useQuery({
    ...pullRequestChoicesOptions(url, account),
    enabled: isOpen && Boolean(account),
    meta: { errorTitle: "Couldn’t read the choices" },
  })
  return (
    <ChoicePopover
      choices={data && choices(data)}
      from={hostName(hostOf(url))}
      isOpen={isOpen}
      isPending={isPending}
      label={label}
      onOpenChange={setOpen}
      onPick={({ id, isOn }) => changePullRequest(url, toChange(id, !isOn))}
      refetch={refetch}
    />
  )
}
