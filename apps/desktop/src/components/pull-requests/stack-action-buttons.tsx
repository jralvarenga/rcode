import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { GitMerge, ListRestart } from "lucide-react"

import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import type { StackAction } from "@/lib/pull-requests/stack-actions"
import { openStackDialog } from "@/lib/pull-requests/stack-run"

interface Props {
  /** The pull request the stack is seen from: a merge goes up to it. */
  url: string
  className?: string
  /** Runs before the dialog opens, like closing the popover it's in. */
  onOpen?: () => void
}

/** Merge stack and Rebase stack, where a GitHub stack is shown. */
export function StackActionButtons({ url, className, onOpen }: Props) {
  // Only GitHub merges and rebases stacks.
  if (readPullRequestUrl(url)?.host !== "github") return null
  const open = (action: StackAction) => () => {
    onOpen?.()
    openStackDialog(url, action)
  }
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Button onClick={open("rebase")} size="xs" variant="ghost">
        <ListRestart aria-hidden="true" />
        Rebase stack
      </Button>
      <Button onClick={open("merge")} size="xs" variant="secondary">
        <GitMerge aria-hidden="true" />
        Merge stack
      </Button>
    </div>
  )
}
