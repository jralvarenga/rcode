import { Button } from "@repo/ui/components/button"
import { MessageCircleQuestionMark } from "lucide-react"

import { RunApproval } from "@/components/workflows/run-approval"
import { RunPaused } from "@/components/workflows/run-paused"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useRunAsking } from "@/hooks/workflows/use-run-asking"
import { currentStep, needsPerson } from "@/lib/workflows/engine"
import type { WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
}

/**
 * What a run needs from the person, always in view under its steps. One that
 * goes on by itself has none.
 */
export function RunDock({ run }: Props) {
  const { goTo } = useTabActions()
  const askingId = useRunAsking(run)
  const at = currentStep(run)
  if (!askingId && (!at || !needsPerson(run))) return null

  // Each step has a dock of its own, so nothing said about one reaches another.
  const key = at && `${at.step.id}:${at.state.attempts}`
  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pb-5">
      <div className="rounded-xl border bg-card shadow-sm">
        {askingId ? (
          <div className="flex items-center gap-2 py-2 pr-2 pl-3.5 text-sm">
            <MessageCircleQuestionMark
              aria-hidden="true"
              className="size-4 shrink-0 text-question"
            />
            <p className="min-w-0 flex-1 truncate">
              Its agent needs your answer
            </p>
            <Button onClick={() => void goTo(askingId)} size="sm">
              Open chat
            </Button>
          </div>
        ) : at && run.status !== "paused" && at.step.kind === "approval" ? (
          <RunApproval key={key} run={run} step={at.step} />
        ) : (
          at && <RunPaused at={at} key={key} run={run} />
        )}
      </div>
    </div>
  )
}
