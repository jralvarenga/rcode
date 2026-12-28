import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"
import { CirclePause, MessageCircleQuestionMark } from "lucide-react"
import type { ReactNode } from "react"

import { ErrorDetails } from "@/components/error-details"
import { RunApproval } from "@/components/workflows/run-approval"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useRunAsking } from "@/hooks/workflows/use-run-asking"
import { currentStep, needsPerson } from "@/lib/workflows/engine"
import { resumeWorkflowRun } from "@/lib/workflows/runner"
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
  const resume = useMutation({
    mutationFn: () => resumeWorkflowRun(run.id),
    meta: { errorTitle: `Couldn’t go on with “${run.title}”` },
  })
  const at = currentStep(run)

  if (askingId) {
    return (
      <Dock>
        <Line
          icon={<MessageCircleQuestionMark className="text-question" />}
          text="Its agent needs your answer"
        >
          <Button onClick={() => void goTo(askingId)} size="sm">
            Open chat
          </Button>
        </Line>
      </Dock>
    )
  }
  if (!at || !needsPerson(run)) return null
  if (run.status !== "paused" && at.step.kind === "approval") {
    return (
      <Dock>
        <RunApproval key={at.step.id} run={run} step={at.step} />
      </Dock>
    )
  }
  return (
    <Dock>
      <Line
        icon={<CirclePause className="text-warning" />}
        text={`Paused at “${at.step.title}”`}
      >
        {at.state.error && (
          <ErrorDetails
            message={at.state.error}
            title={`“${at.step.title}” stopped`}
          />
        )}
        <Button
          disabled={resume.isPending}
          onClick={() => resume.mutate()}
          size="sm"
        >
          Try again
        </Button>
      </Line>
    </Dock>
  )
}

function Dock({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pb-5">
      <div className="rounded-xl border bg-card shadow-sm">{children}</div>
    </div>
  )
}

interface LineProps {
  icon: ReactNode
  text: string
  children: ReactNode
}

function Line({ icon, text, children }: LineProps) {
  return (
    <div className="flex items-center gap-2 py-2 pr-2 pl-3.5 text-sm [&>svg]:size-4 [&>svg]:shrink-0">
      {icon}
      <p className="min-w-0 flex-1 truncate">{text}</p>
      {children}
    </div>
  )
}
