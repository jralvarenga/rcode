import { Button } from "@repo/ui/components/button"
import { GitMergeConflict } from "lucide-react"

import { useAskAgent } from "@/hooks/pull-requests/use-ask-agent"
import type { PullRequestDetail } from "@/models/pull-request"

/**
 * Takes Merge's place while there are conflicts. Opens the pull request's chat
 * with the request written, for the person to send.
 */
export function ResolveConflictsButton({ pr }: { pr: PullRequestDetail }) {
  const { ask } = useAskAgent(pr)
  return (
    <Button
      onClick={() => ask("fixConflicts")}
      size="sm"
      title="Ask an agent to resolve them in this pull request’s chat"
      variant="ghost"
    >
      <GitMergeConflict aria-hidden="true" className="text-warning" />
      Resolve conflicts
    </Button>
  )
}
