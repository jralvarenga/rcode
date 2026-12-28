import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { useMutation } from "@tanstack/react-query"
import { ChevronDown } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { CancelRunDialog } from "@/components/workflows/cancel-run-dialog"
import { RunApproval } from "@/components/workflows/run-approval"
import { RunMark } from "@/components/workflows/run-mark"
import { RunStep } from "@/components/workflows/run-step"
import { taskStatus } from "@/lib/chat/delegates"
import { useChatStore } from "@/lib/chat/store"
import { formatRelativeTime } from "@/lib/utils"
import { describeRun } from "@/lib/workflows/describe"
import { currentStep, isEnded, needsPerson } from "@/lib/workflows/engine"
import { resumeWorkflowRun } from "@/lib/workflows/runner"
import type { WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  /** Whether a link points at it. */
  isChosen: boolean
}

/** A run, which opens to its steps and what the person can do about it. */
export function RunRow({ run, isChosen }: Props) {
  const row = useRef<HTMLLIElement>(null)
  // Undefined until the person opens or closes it.
  const [isOpen, setOpen] = useState<boolean>()
  const [isCancelling, setCancelling] = useState(false)
  const at = currentStep(run)
  const chatId = run.status === "running" ? at?.state.chatId : undefined
  const isAsking = useChatStore(({ chats }) => {
    const chat = chatId ? chats[chatId] : undefined
    return chat !== undefined && taskStatus(chat) === "waiting"
  })
  const resume = useMutation({
    mutationFn: () => resumeWorkflowRun(run.id),
    meta: { errorTitle: `Couldn’t go on with “${run.title}”` },
  })
  const isWaiting = needsPerson(run)

  useEffect(() => {
    if (!isChosen) return
    setOpen(true)
    row.current?.scrollIntoView({ block: "center" })
  }, [isChosen])

  return (
    <li ref={row}>
      <Collapsible
        onOpenChange={(next) => setOpen(next)}
        open={isOpen ?? isWaiting}
      >
        <CollapsibleTrigger className="group/run flex min-h-15 w-full cursor-default items-center gap-3 px-3 py-2 text-left -outline-offset-2 transition-colors duration-100 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring/60 motion-reduce:transition-none">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70 [&_svg]:size-4.5">
            <RunMark run={run} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-medium">{run.title}</span>
            <span className="truncate text-xs text-muted-foreground">
              {isAsking ? "Its agent needs your answer · " : ""}
              {describeRun(run)}
            </span>
          </span>
          <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
            {formatRelativeTime(new Date(run.endedAt ?? run.startedAt))}
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-open/run:rotate-180 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
          <div className="flex flex-col gap-4 py-3 pr-4 pl-15">
            <ol className="flex flex-col gap-2 text-sm">
              {run.steps.map((step, index) => {
                const state = run.states[index]
                return (
                  state && (
                    <RunStep
                      key={step.id}
                      run={run}
                      state={state}
                      step={step}
                    />
                  )
                )
              })}
            </ol>
            {isWaiting && at?.step.kind === "approval" && (
              <RunApproval key={at.step.id} run={run} step={at.step} />
            )}
            {!isEnded(run) && (
              <div className="flex justify-end gap-2">
                <Button
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => setCancelling(true)}
                  size="sm"
                  variant="ghost"
                >
                  Cancel run
                </Button>
                {run.status === "paused" && (
                  <Button
                    disabled={resume.isPending}
                    onClick={() => resume.mutate()}
                    size="sm"
                  >
                    Resume
                  </Button>
                )}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
      <CancelRunDialog
        onOpenChange={setCancelling}
        open={isCancelling}
        run={run}
      />
    </li>
  )
}
