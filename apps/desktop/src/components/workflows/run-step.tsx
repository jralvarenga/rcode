import { Button } from "@repo/ui/components/button"
import { Check, UserRound, X } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { Markdown } from "@/components/chat/reply/markdown"
import { ErrorDetails } from "@/components/error-details"
import { StepKindIcon } from "@/components/workflows/step-kind-icon"
import { StepResult } from "@/components/workflows/step-result"
import { TrackStep, type TrackTone } from "@/components/workflows/track-step"
import { WorkingRing } from "@/components/working-ring"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { formatDuration } from "@/lib/chat/activity"
import { useChatStore } from "@/lib/chat/store"
import { fillIn } from "@/lib/workflows/definition"
import { describeStep } from "@/lib/workflows/describe"
import { currentStep, isEnded } from "@/lib/workflows/engine"
import type { StepState, WorkflowRun, WorkflowStep } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  step: WorkflowStep
  state: StepState
}

/** A step of a run: how it stands, who did it, and what it ended with. */
export function RunStep({ run, step, state }: Props) {
  const { goTo } = useTabActions()
  const { chatId, error, output, status, startedAt, endedAt } = state
  const hasChat = useChatStore(({ chats, saved }) =>
    Boolean(chatId && (chats[chatId] ?? saved[chatId]))
  )
  const tone = toneOf(run, step, state)
  const isAsked = tone === "asking" && step.kind === "approval"
  const message =
    isAsked &&
    step.message &&
    (run.script ? step.message : fillIn(step.message, run)).trim()
  const words = describeStep(run, state)
  // How long the person or a wait took says nothing.
  const isTimed = step.kind === "agent" || step.kind === "script"
  return (
    <TrackStep
      end={
        <>
          {words && <span>{words}</span>}
          {/* A paused run says it in its dock. */}
          {status === "failed" && error && run.status !== "paused" && (
            <ErrorDetails message={error} title={`“${step.title}” stopped`} />
          )}
          {isTimed && startedAt && (endedAt || tone === "working") && (
            <Elapsed endedAt={endedAt} startedAt={startedAt} />
          )}
          {hasChat && chatId ? (
            <Button
              className="-mr-2 font-normal text-muted-foreground hover:text-foreground"
              onClick={() => void goTo(chatId)}
              size="xs"
              variant="ghost"
            >
              {step.kind === "agent" && <AgentIcon agent={step.model.agent} />}
              Open chat
            </Button>
          ) : (
            step.kind === "agent" && (
              <span className="flex items-center gap-1.5">
                {/* Until it starts, its mark on the line is the same. */}
                {tone !== "pending" && (
                  <AgentIcon agent={step.model.agent} className="size-3.5" />
                )}
                {step.model.name}
              </span>
            )
          )}
        </>
      }
      isCurrent={
        !isEnded(run) &&
        (currentStep(run)?.step === step ||
          (Boolean(run.script) && (tone === "working" || tone === "asking")))
      }
      mark={<StepMark step={step} tone={tone} />}
      title={step.title}
      tone={tone}
    >
      {message && (
        <div className="pb-1">
          <Markdown isStreaming={false} text={message} />
        </div>
      )}
      {step.kind === "script" && step.expectedCommand && (
        <pre className="font-mono text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {step.expectedCommand}
        </pre>
      )}
      {output && (
        <StepResult isOpen={status === "failed"} output={output} step={step} />
      )}
    </TrackStep>
  )
}

function toneOf(
  run: WorkflowRun,
  step: WorkflowStep,
  { status }: StepState
): TrackTone {
  if (status === "completed") return "done"
  if (status === "failed") return "failed"
  if (status === "pending" || isEnded(run)) return "pending"
  if (status === "running")
    return run.status === "running" ? "working" : "plain"
  return step.kind === "approval" ? "asking" : "plain"
}

function StepMark({ step, tone }: { step: WorkflowStep; tone: TrackTone }) {
  const label = {
    done: "Done",
    failed: "Not done",
    working: "Working",
    asking: "Waits for you",
    pending: "Not started",
    plain: "Waiting",
  }[tone]
  return (
    <>
      {tone === "done" ? (
        <Check aria-hidden="true" />
      ) : tone === "failed" ? (
        <X aria-hidden="true" />
      ) : tone === "working" ? (
        <WorkingRing />
      ) : tone === "asking" ? (
        <UserRound aria-hidden="true" />
      ) : (
        <StepKindIcon className="size-3.5" step={step} />
      )}
      <span className="sr-only">{label}</span>
    </>
  )
}

function Elapsed(props: { startedAt: number; endedAt?: number }) {
  const elapsed = useElapsed(props.startedAt, props.endedAt)
  return <span className="tabular-nums">{formatDuration(elapsed)}</span>
}
