import { ConnectSteps } from "@/components/settings/connection/connect-steps"
import { Panel } from "@/components/settings/connection/panel"
import { ConnectionTest } from "@/components/settings/providers/connection-test"
import { ProviderAccount } from "@/components/settings/providers/provider-account"
import { ProviderKeys } from "@/components/settings/providers/provider-keys"
import { ProviderTask } from "@/components/settings/providers/provider-task"
import { ProviderVersion } from "@/components/settings/providers/provider-version"
import { useAgentTask, useStartAgentTask } from "@/hooks/agents/use-agent-tasks"
import {
  describeStatus,
  describeTask,
  relevantTask,
} from "@/lib/agents/describe-status"
import type { AgentProvider } from "@/lib/agents/providers"
import type { AgentStatus } from "@/models/agents/connection"

interface Props {
  provider: AgentProvider
  status: AgentStatus
}

/** The selected provider: its account or the steps to one, then its CLI. */
export function ProviderPanel({ provider, status }: Props) {
  const latestTask = useAgentTask(provider.id)
  const task = relevantTask(status, latestTask)
  const start = useStartAgentTask(provider.id)
  const isConnected = status.installed && status.auth === "signedIn"
  const isBusy = start.isPending || task?.status === "running"

  return (
    <Panel
      name={provider.name}
      title={isConnected ? provider.name : `Connect ${provider.name}`}
      description={provider.note}
      message={status.message}
      status={
        task
          ? describeTask(provider, task)
          : describeStatus(status, latestTask).label
      }
      step={`${status.installed} ${status.auth} ${task?.status} ${start.status}`}
    >
      {isConnected ? null : (
        <ConnectSteps
          name={provider.name}
          cli={provider.cli}
          isInstalled={status.installed}
          installCommand={status.installCommand}
          signInHint={
            <code className="font-mono text-xs wrap-anywhere select-text">
              {status.signInCommand}
            </code>
          }
          isBusy={isBusy}
          taskKind={task?.kind}
          task={task ? <ProviderTask provider={provider} task={task} /> : null}
          onStart={start.mutate}
        />
      )}
      {status.installed ? (
        <ul className="flex flex-col">
          {isConnected ? (
            <ProviderAccount
              provider={provider}
              status={status}
              task={task}
              isBusy={isBusy}
              onSignIn={() => start.mutate("signIn")}
            />
          ) : null}
          <ProviderKeys key={provider.id} provider={provider} />
          <ConnectionTest provider={provider} />
          <ProviderVersion
            provider={provider}
            status={status}
            task={task}
            isBusy={isBusy}
            onUpdate={() => start.mutate("update")}
          />
        </ul>
      ) : null}
    </Panel>
  )
}
