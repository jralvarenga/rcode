import { AgentIcon } from "@/components/agent-icon"
import { Branch, Twig, type TwigState } from "@/components/chat/reply/branch"
import { useTasks } from "@/contexts/chat/tasks-context"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { isOver, type TaskRow } from "@/lib/chat/delegates"
import { agentNames } from "@/lib/chat/options"
import { hasModifier } from "@/lib/platform"
import type { TaskStatus } from "@/models/orchestration"

const states: Record<TaskStatus, TwigState> = {
  starting: "running",
  running: "running",
  waiting: "waiting",
  completed: "done",
  failed: "failed",
  interrupted: "stopped",
  cancelled: "stopped",
}

interface Props {
  turnId: string
}

/**
 * The tasks a reply handed to other agents (FR-OR-6), one twig each. A twig
 * opens the chat that works on it.
 */
export function TaskBranch({ turnId }: Props) {
  const tasks = useTasks().filter((task) => task.turnId === turnId)
  if (!tasks.length) return null
  const isWorking = tasks.some(({ status }) => !isOver(status))
  const names = [...new Set(tasks.map(({ agent }) => agentNames[agent]))]
  const what = names.length > 2 ? `${names.length} agents` : names.join(" and ")
  return (
    <Branch
      isWorking={isWorking}
      title={isWorking ? `Handing work to ${what}` : `Handed work to ${what}`}
    >
      {tasks.map((task) => (
        <TaskTwig key={task.id} task={task} />
      ))}
    </Branch>
  )
}

function TaskTwig({ task }: { task: TaskRow }) {
  const { id, title, agent, status, line, startedAt, endedAt } = task
  const { goTo, openInBackground } = useTabActions()
  const elapsed = useElapsed(startedAt, endedAt)
  return (
    <Twig
      agent={
        <>
          <AgentIcon agent={agent} />
          {agentNames[agent]}
        </>
      }
      elapsed={elapsed}
      id={id}
      line={line}
      onOpen={(event) => {
        if (hasModifier(event)) openInBackground(id)
        else void goTo(id)
      }}
      state={states[status]}
      title={title}
    />
  )
}
