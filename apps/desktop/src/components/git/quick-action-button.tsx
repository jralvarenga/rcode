import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { CloudUpload } from "lucide-react"

import { useQuickAction } from "@/hooks/git/use-quick-action"
import type { GitTarget } from "@/lib/git/dialogs"
import { useGitProgress } from "@/lib/git/progress"
import type { QuickAction } from "@/lib/git/quick-action"

interface Props {
  target: GitTarget
  /** `undefined` while one runs that has nothing left to offer. */
  action: QuickAction | undefined
  branch: string
  /** `pull request` or `merge request`. */
  noun: string
  isBusy: boolean
  /** Asks before it touches the default branch. */
  onAsk: () => void
}

/** Every step left in one click. While it runs, it says which one it's on. */
export function QuickActionButton({
  target,
  action,
  branch,
  noun,
  isBusy,
  onAsk,
}: Props) {
  const run = useQuickAction(target, noun)
  const progress = useGitProgress((state) => state[target.checkout])
  if (!action && !progress) return null
  return (
    <Button
      className="w-full"
      disabled={isBusy || !action}
      onClick={() => {
        if (!action) return
        if (action.needsApproval) onAsk()
        else run.mutate({ steps: action.steps, branch, startsBranch: false })
      }}
      size="sm"
    >
      {progress ? <Spinner /> : <CloudUpload aria-hidden="true" />}
      <span aria-live="polite" className="truncate">
        {progress ?? action?.label}
      </span>
    </Button>
  )
}
