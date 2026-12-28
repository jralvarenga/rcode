import { Button } from "@repo/ui/components/button"
import { InputGroupTextarea } from "@repo/ui/components/input-group"
import { useMutation } from "@tanstack/react-query"
import { UserRound } from "lucide-react"
import { useState } from "react"

import { StepKindIcon } from "@/components/workflows/step-kind-icon"
import { useSettled } from "@/hooks/use-settled"
import { useStepScript } from "@/hooks/workflows/use-step-script"
import { hasModifier, modifierKey } from "@/lib/platform"
import { keepNote, readNote } from "@/lib/workflows/notes"
import { answerRun } from "@/lib/workflows/runner"
import type { ApprovalStep, WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  step: ApprovalStep
}

/** What a run waits for the person to decide. No agent can answer it. */
export function RunApproval({ run, step }: Props) {
  const [note, setNote] = useState(() => readNote(run.id, step.id))
  // A script never asks, so this is where the person sees what will run.
  const next = run.steps[run.steps.indexOf(step) + 1]
  const script = useStepScript(next)
  const isSettled = useSettled()
  const answer = useMutation({
    mutationFn: (isApproved: boolean) =>
      answerRun(run.id, step.id, { isApproved, note }),
    onSuccess: () => keepNote(run.id, step.id, ""),
    meta: { errorTitle: `Couldn’t answer “${step.title}”` },
  })
  const isHeld = !isSettled || answer.isPending
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2 px-3.5 pt-2.5 pb-1 text-sm">
        <span className="flex h-5 items-center">
          <UserRound aria-hidden="true" className="size-3.5 text-question" />
        </span>
        <p className="min-w-0 flex-1 font-medium wrap-anywhere">{step.title}</p>
      </div>
      {next && (
        <div className="flex gap-2 px-3.5 py-1 text-sm">
          <span className="flex h-5 items-center">
            <StepKindIcon className="size-3.5" step={next} />
          </span>
          <p className="shrink-0 text-muted-foreground">
            {next.kind === "script" && !script
              ? "The script it would run is no longer in the project"
              : next.kind === "script"
                ? "Approving runs"
                : "Approving starts"}
          </p>
          {script ? (
            <pre
              className="max-h-32 min-w-0 flex-1 scroll-fade overflow-y-auto rounded-sm font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
              tabIndex={0}
            >
              {script.command}
            </pre>
          ) : (
            next.kind !== "script" && (
              <p className="min-w-0 truncate">{next.title}</p>
            )
          )}
        </div>
      )}
      <div className="flex flex-wrap items-end justify-end gap-1.5 p-2">
        <InputGroupTextarea
          aria-label="Note for the next steps"
          className="max-h-40 min-h-8 min-w-48 px-1.5 py-1.5 leading-5"
          disabled={answer.isPending}
          maxLength={10_000}
          onChange={(event) => {
            setNote(event.target.value)
            keepNote(run.id, step.id, event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !hasModifier(event)) return
            event.preventDefault()
            if (!isHeld && !event.repeat) answer.mutate(true)
          }}
          placeholder="Add a note for the next steps"
          rows={1}
          value={note}
        />
        <Button
          className="text-muted-foreground hover:text-foreground"
          disabled={isHeld}
          onClick={() => answer.mutate(false)}
          size="sm"
          variant="ghost"
        >
          Reject and stop
        </Button>
        <Button
          disabled={isHeld}
          onClick={() => answer.mutate(true)}
          size="sm"
          title={`Approve (${modifierKey}↵ in the note)`}
        >
          Approve
        </Button>
      </div>
    </div>
  )
}
