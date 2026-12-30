import { useState } from "react"

import { CommitDialog } from "@/components/git/commit-dialog"
import { DefaultBranchDialog } from "@/components/git/default-branch-dialog"
import { PublishDialog } from "@/components/git/publish-dialog"
import { PullRequestDialog } from "@/components/git/pull-request-dialog"
import { PushDialog } from "@/components/git/push-dialog"
import { useGitDialog } from "@/lib/git/dialogs"

/** Whichever git dialog is open, over any page. */
export function GitDialogs() {
  const { dialog, visit } = useGitDialog()
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(dialog)
  if (dialog && dialog !== last) setLast(dialog)
  if (!last) return null
  const open = dialog !== undefined
  const { kind, ...target } = last
  if (kind === "commit") {
    return <CommitDialog key={visit} open={open} target={target} />
  }
  if (kind === "push") {
    return <PushDialog key={visit} open={open} target={target} />
  }
  if (kind === "defaultBranch") {
    return <DefaultBranchDialog key={visit} open={open} target={target} />
  }
  if (kind === "publish") {
    return <PublishDialog key={visit} open={open} target={target} />
  }
  return <PullRequestDialog key={visit} open={open} target={target} />
}
