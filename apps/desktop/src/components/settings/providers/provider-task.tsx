import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"

import { ErrorDetails } from "@/components/error-details"
import { CommandLog } from "@/components/settings/connection/command-log"
import {
  useCancelAgentTask,
  useDismissAgentTask,
} from "@/hooks/agents/use-agent-tasks"
import { useScrollIntoView } from "@/hooks/use-scroll-into-view"
import { describeTask, taskErrorTitle } from "@/lib/agents/describe-status"
import type { AgentProvider } from "@/lib/agents/providers"
import { openExternal } from "@/lib/external"
import type { AgentTask } from "@/models/agents/connection"

interface Props {
  provider: AgentProvider
  task: AgentTask
}

/** What a provider's command is doing, or why it stopped. */
export function ProviderTask({ provider, task }: Props) {
  const cancel = useCancelAgentTask(provider.id)
  const dismiss = useDismissAgentTask(provider.id)
  const signIn = useMutation({ mutationFn: openExternal })
  const taskRef = useScrollIntoView(`${task.status} ${task.url}`)
  const isRunning = task.status === "running"
  const signInUrl = isRunning && task.kind === "signIn" ? task.url : null
  // The sign-in URL has its own button; the rest can hold a device code.
  const lines = task.output.filter((line) => line.trim() !== signInUrl)

  return (
    <div ref={taskRef} className="flex scroll-my-8 flex-col gap-4">
      {task.status === "failed" ? (
        <p className="flex items-center gap-1.5 text-muted-foreground">
          This didn’t finish.
          <ErrorDetails
            message={describeTask(provider, task)}
            title={taskErrorTitle(provider, task.kind)}
          />
        </p>
      ) : (
        <p className="text-muted-foreground">{describeTask(provider, task)}</p>
      )}
      {lines.length > 0 || (isRunning && task.kind !== "signIn") ? (
        <CommandLog command={task.command} output={lines} />
      ) : null}
      <div className="flex gap-2">
        {signInUrl ? (
          <Button
            size="sm"
            disabled={signIn.isPending}
            onClick={() => signIn.mutate(signInUrl)}
          >
            Open sign-in page
          </Button>
        ) : null}
        <Button
          size="sm"
          variant={signInUrl ? "ghost" : "outline"}
          disabled={isRunning && cancel.isPending}
          onClick={() => (isRunning ? cancel.mutate() : dismiss())}
        >
          {isRunning ? "Cancel" : "Dismiss"}
        </Button>
      </div>
    </div>
  )
}
