import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { cn } from "@repo/ui/lib/utils"
import {
  Check,
  ChevronDown,
  Circle,
  Hourglass,
  MessageSquare,
  X,
} from "lucide-react"

import { Markdown } from "@/components/chat/reply/markdown"
import { ErrorDetails } from "@/components/error-details"
import { WorkingRing } from "@/components/working-ring"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import { describeStep } from "@/lib/workflows/describe"
import type { StepState, WorkflowRun, WorkflowStep } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  step: WorkflowStep
  state: StepState
}

/** A step of a run: how it stands, its chat, and what it ended with. */
export function RunStep({ run, step, state }: Props) {
  const { goTo } = useTabActions()
  const { chatId, error, output, status } = state
  const hasChat = useChatStore(({ chats, saved }) =>
    Boolean(chatId && (chats[chatId] ?? saved[chatId]))
  )
  const isOver = run.endedAt !== undefined
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-4 shrink-0 items-center justify-center [&>svg]:size-4">
        {status === "completed" ? (
          <Check aria-hidden="true" className="text-success" />
        ) : status === "failed" ? (
          <X aria-hidden="true" className="text-destructive" />
        ) : status === "pending" || isOver ? (
          <Circle aria-hidden="true" className="text-muted-foreground/50" />
        ) : status === "running" && run.status === "running" ? (
          <WorkingRing />
        ) : (
          <Hourglass aria-hidden="true" className="text-muted-foreground" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-h-6 items-center gap-2">
          <p
            className={cn(
              "min-w-0 truncate",
              status === "pending" && "text-muted-foreground"
            )}
            title={step.title}
          >
            {step.title}
          </p>
          <p className="shrink-0 text-xs text-muted-foreground">
            {describeStep(run, state) || (
              <span className="sr-only">
                {status === "completed"
                  ? "Done"
                  : status === "running" && !isOver
                    ? "Working"
                    : "Not done"}
              </span>
            )}
          </p>
          <span className="flex-1" />
          {error && status === "failed" && (
            <ErrorDetails message={error} title={`“${step.title}” stopped`} />
          )}
          {hasChat && chatId && (
            <Button
              className="text-muted-foreground hover:text-foreground"
              onClick={() => void goTo(chatId)}
              size="xs"
              variant="ghost"
            >
              <MessageSquare />
              Open chat
            </Button>
          )}
        </div>
        {output && (
          <Collapsible>
            <CollapsibleTrigger
              render={
                <Button
                  className="group/result -ml-2 text-muted-foreground hover:text-foreground"
                  size="xs"
                  variant="ghost"
                />
              }
            >
              {step.kind === "script" ? "Output" : "Result"}
              <ChevronDown className="transition-transform duration-200 group-data-open/result:rotate-180 motion-reduce:transition-none" />
            </CollapsibleTrigger>
            <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
              <div className="mt-1 rounded-lg bg-muted/50">
                <div className="max-h-80 scroll-fade overflow-y-auto px-3 py-2.5">
                  {step.kind === "agent" ? (
                    <Markdown isStreaming={false} look="quiet" text={output} />
                  ) : (
                    <pre
                      className={cn(
                        "text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground",
                        step.kind === "script" ? "font-mono" : "font-sans"
                      )}
                    >
                      {output}
                    </pre>
                  )}
                </div>
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </li>
  )
}
