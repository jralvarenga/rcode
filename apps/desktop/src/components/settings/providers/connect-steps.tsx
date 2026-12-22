import { Button } from "@repo/ui/components/button"

import { Step } from "@/components/settings/connection/step"
import { ProviderTask } from "@/components/settings/providers/provider-task"
import type { AgentProvider } from "@/lib/agents/providers"
import type {
  AgentStatus,
  AgentTask,
  AgentTaskKind,
} from "@/models/agents/connection"

interface Props {
  provider: AgentProvider
  status: AgentStatus
  task: AgentTask | undefined
  isBusy: boolean
  onStart: (kind: AgentTaskKind) => void
}

/** The way to a connected provider: install its CLI, then sign in to it. */
export function ConnectSteps({
  provider,
  status,
  task,
  isBusy,
  onStart,
}: Props) {
  const { installed, installCommand, signInCommand } = status
  const { cli } = provider

  return (
    <ol className="flex flex-col">
      <Step
        number={1}
        state={installed ? "done" : "current"}
        title={installed ? `${cli} is installed` : `Install ${cli}`}
        description={
          installed || task?.kind === "install" ? null : (
            <code className="font-mono text-xs wrap-anywhere select-text">
              {installCommand}
            </code>
          )
        }
        action={
          installed || isBusy ? null : (
            <Button
              size="sm"
              aria-label={`Install ${cli}`}
              onClick={() => onStart("install")}
            >
              Install
            </Button>
          )
        }
      >
        {task?.kind === "install" ? (
          <ProviderTask provider={provider} task={task} />
        ) : null}
      </Step>
      <Step
        number={2}
        state={installed ? "current" : "upcoming"}
        title={`Sign in to ${provider.name}`}
        description={
          task?.kind === "signIn" ? null : (
            <code className="font-mono text-xs wrap-anywhere select-text">
              {signInCommand}
            </code>
          )
        }
        action={
          installed && !isBusy ? (
            <Button
              size="sm"
              aria-label={`Sign in to ${provider.name}`}
              onClick={() => onStart("signIn")}
            >
              Sign in
            </Button>
          ) : null
        }
      >
        {task?.kind === "signIn" ? (
          <ProviderTask provider={provider} task={task} />
        ) : null}
      </Step>
    </ol>
  )
}
