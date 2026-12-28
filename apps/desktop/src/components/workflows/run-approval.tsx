import { Button } from "@repo/ui/components/button"
import { Textarea } from "@repo/ui/components/textarea"
import { useMutation } from "@tanstack/react-query"
import { useId, useState } from "react"

import { Markdown } from "@/components/chat/reply/markdown"
import { useStepScript } from "@/hooks/workflows/use-step-script"
import { fillIn } from "@/lib/workflows/definition"
import { answerRun } from "@/lib/workflows/runner"
import type { ApprovalStep, WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  step: ApprovalStep
}

/** What a run waits for the person to decide. No agent can answer it. */
export function RunApproval({ run, step }: Props) {
  const id = useId()
  const [note, setNote] = useState("")
  // A script never asks, so this is where the person sees what will run.
  const next = run.steps[run.steps.indexOf(step) + 1]
  const script = useStepScript(next)
  const answer = useMutation({
    mutationFn: (isApproved: boolean) =>
      answerRun(run.id, step.id, { isApproved, note }),
    meta: { errorTitle: `Couldn’t answer “${step.title}”` },
  })
  const message = step.message && fillIn(step.message, run).trim()
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <p className="font-medium wrap-anywhere">{step.title}</p>
      {message && (
        <div className="max-h-96 scroll-fade overflow-y-auto">
          <Markdown isStreaming={false} text={message} />
        </div>
      )}
      {next?.kind === "script" && (
        <div className="flex flex-col gap-1.5 text-sm">
          <p className="text-muted-foreground">
            {script
              ? `Approving runs the script “${script.name}”:`
              : "The script it would run is no longer in the project."}
          </p>
          {script && (
            <div className="rounded-lg bg-muted/50">
              <pre className="max-h-40 scroll-fade overflow-y-auto px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                {script.command}
              </pre>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <label className="text-sm text-muted-foreground" htmlFor={id}>
          Note for the next steps, if any
        </label>
        <Textarea
          className="max-h-40 min-h-10"
          disabled={answer.isPending}
          id={id}
          maxLength={10_000}
          onChange={(event) => setNote(event.target.value)}
          value={note}
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button
          disabled={answer.isPending}
          onClick={() => answer.mutate(false)}
          size="sm"
          variant="outline"
        >
          Reject and stop
        </Button>
        <Button
          disabled={answer.isPending}
          onClick={() => answer.mutate(true)}
          size="sm"
        >
          Approve
        </Button>
      </div>
    </div>
  )
}
