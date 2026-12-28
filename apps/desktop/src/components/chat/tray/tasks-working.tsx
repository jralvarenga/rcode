import { Button } from "@repo/ui/components/button"
import {
  ChevronRight,
  KeyRound,
  ShieldQuestionMark,
  Square,
} from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { WorkingRing } from "@/components/working-ring"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { formatDuration } from "@/lib/chat/activity"
import type { TaskRow } from "@/lib/chat/delegates"
import { agentNames } from "@/lib/chat/options"
import { cancelTask } from "@/lib/orchestration/runner"
import { hasModifier } from "@/lib/platform"

/** Below this, a running clock says nothing. */
const SHOW_CLOCK_AFTER_MS = 3000

interface Props {
  /** The tasks that aren't over, in the order they started. */
  tasks: readonly TaskRow[]
}

/**
 * The tasks other agents work on for this chat, above its composer. A row
 * opens the chat of its task, and its button calls the task off.
 */
export function TasksWorking({ tasks }: Props) {
  return (
    <section
      aria-label="Tasks at work"
      className="flex flex-col rounded-xl bg-muted/60 p-1 text-sm"
    >
      {tasks.map((task) => (
        <TaskAtWork key={task.id} task={task} />
      ))}
    </section>
  )
}

function TaskAtWork({ task }: { task: TaskRow }) {
  const { id, title, agent, status, startedAt, wantsSecret } = task
  const { goTo, openInBackground } = useTabActions()
  const elapsed = useElapsed(startedAt, undefined)
  const isWaiting = status === "waiting"

  return (
    <div className="flex h-7 items-center gap-1 rounded-lg pr-0.5 hover:bg-foreground/5">
      <button
        className="group/row flex h-full min-w-0 flex-1 cursor-default items-center gap-2 rounded-lg pr-1 pl-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onClick={(event) => {
          if (hasModifier(event)) openInBackground(id)
          else void goTo(id)
        }}
        title={`Open ${title}`}
        type="button"
      >
        {isWaiting && wantsSecret ? (
          <KeyRound
            aria-hidden="true"
            className="size-3.5 shrink-0 text-question"
          />
        ) : isWaiting ? (
          <ShieldQuestionMark
            aria-hidden="true"
            className="size-3.5 shrink-0 text-question"
          />
        ) : (
          <WorkingRing className="size-3.5 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {isWaiting && (
          <span className="shrink-0 text-xs text-question">
            {wantsSecret ? "Needs a secret" : "Needs your answer"}
          </span>
        )}
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AgentIcon agent={agent} />
          {agentNames[agent]}
        </span>
        {elapsed >= SHOW_CLOCK_AFTER_MS && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatDuration(elapsed)}
          </span>
        )}
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover/row:translate-x-0.5 motion-reduce:transition-none"
        />
      </button>
      <Button
        aria-label={`Stop ${title}`}
        className="text-muted-foreground"
        onClick={() => cancelTask(id)}
        size="icon-xs"
        title="Stop this task"
        variant="ghost"
      >
        <Square className="size-3 fill-current" />
      </Button>
    </div>
  )
}
