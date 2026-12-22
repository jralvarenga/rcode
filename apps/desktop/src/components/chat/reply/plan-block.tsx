import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import { cn } from "@repo/ui/lib/utils"
import { Circle, CircleCheck, CircleDot } from "lucide-react"
import { useState } from "react"

import { PieceIn } from "@/components/chat/piece-in"
import { TextIn } from "@/components/chat/text-in"
import type { PlanStep } from "@/models/agents/session"

const icons = { pending: Circle, running: CircleDot, done: CircleCheck }
const labels = { pending: "To do", running: "In progress", done: "Done" }

interface Props {
  steps: PlanStep[]
  isActive: boolean
}

/** The agent's own to-do list. It folds once everything is checked off. */
export function PlanBlock({ steps, isActive }: Props) {
  const [open, setOpen] = useState<boolean>()
  if (!steps.length) return null
  const done = steps.filter(({ status }) => status === "done").length

  return (
    <TraceCollapsible onOpenChange={setOpen} open={open ?? done < steps.length}>
      <TraceCollapsibleTrigger>
        <TraceLine>
          <TraceTitle className="overflow-x-clip overflow-y-visible">
            <TextIn>Plan</TextIn>
          </TraceTitle>
          <TraceDescription>
            {done} of {steps.length}
          </TraceDescription>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <Trace>
          {steps.map(({ text, status }, index) => {
            const Icon = icons[status]
            return (
              <TraceLine
                className="items-start"
                // biome-ignore lint/suspicious/noArrayIndexKey: two steps can say the same
                key={`${index} ${text}`}
                status={
                  isActive && status === "running" ? "running" : undefined
                }
              >
                <TraceIcon className="mt-0.5">
                  <PieceIn>
                    <Icon
                      className={cn(
                        "transition-colors duration-300",
                        status === "done" && "text-success"
                      )}
                    />
                  </PieceIn>
                </TraceIcon>
                <TraceTitle
                  className={cn(
                    "overflow-visible whitespace-normal transition-opacity duration-300",
                    status === "done" && "opacity-60"
                  )}
                >
                  <span className="sr-only">{labels[status]}: </span>
                  <TextIn>{text}</TextIn>
                </TraceTitle>
              </TraceLine>
            )
          })}
        </Trace>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}
