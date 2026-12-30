import { Button } from "@repo/ui/components/button"
import { AccountRow } from "@/components/settings/accounts/account-row"
import { AddAccount } from "@/components/settings/accounts/add-account"
import { HostTask } from "@/components/settings/accounts/host-task"
import { ConnectSteps } from "@/components/settings/connection/connect-steps"
import { Panel } from "@/components/settings/connection/panel"
import {
  useAccountTask,
  useStartAccountTask,
} from "@/hooks/accounts/use-account-tasks"
import { useIsChangingAccount } from "@/hooks/accounts/use-host-status"
import { useCopy } from "@/hooks/use-copy"
import {
  describeHost,
  describeTask,
  relevantTask,
} from "@/lib/accounts/describe-host"
import type { CodeHost } from "@/lib/accounts/hosts"
import type { HostStatus } from "@/models/accounts/connection"

interface Props {
  host: CodeHost
  status: HostStatus
}

/** The selected host: its accounts, or the steps that connect the first one. */
export function HostPanel({ host, status }: Props) {
  const [copied, copy] = useCopy()
  const task = relevantTask(status, useAccountTask(host.id))
  const start = useStartAccountTask(host.id)
  const { accounts } = status
  const isConnected = accounts.length > 0
  const isChanging = useIsChangingAccount(host.id)
  const isBusy = start.isPending || isChanging || task?.status === "running"

  const terminalSignIn = host.terminalSignIn
  const signIn = terminalSignIn && (
    <TerminalSignIn host={host} command={terminalSignIn} />
  )
  const signInAction = terminalSignIn && (
    <Button size="sm" variant="outline" onClick={() => copy(terminalSignIn)}>
      {copied ? "Copied" : "Copy command"}
    </Button>
  )

  return (
    <Panel
      name={host.name}
      title={isConnected ? `${host.name} accounts` : `Connect ${host.name}`}
      description={
        accounts.length > 1 && host.hasManyAccounts
          ? `Pick the account ${host.cli} uses, here and in your terminal.`
          : host.note
      }
      message={status.message}
      status={
        task ? describeTask(host, task) : describeHost(status, task).label
      }
      step={`${status.installed} ${task?.status} ${accounts.length} ${start.status}`}
    >
      {isConnected ? (
        <div className="flex flex-col">
          <ul className="flex flex-col">
            {accounts.map((account) => (
              <AccountRow
                key={account.key}
                host={host}
                account={account}
                canSwitch={host.hasManyAccounts && accounts.length > 1}
                isBusy={isBusy}
                onSignIn={() => start.mutate("signIn")}
              />
            ))}
          </ul>
          {terminalSignIn && status.installed ? (
            <div className="mt-3 flex items-start gap-4">
              <div className="min-w-0 flex-1">{signIn}</div>
              {signInAction}
            </div>
          ) : status.installed ? (
            <AddAccount
              host={host}
              accounts={accounts}
              task={task}
              isBusy={isBusy}
              onSignIn={() => start.mutate("signIn")}
            />
          ) : null}
          {terminalSignIn && task && status.installed ? (
            <HostTask host={host} task={task} />
          ) : null}
        </div>
      ) : null}
      {!isConnected || !status.installed ? (
        <ConnectSteps
          name={host.name}
          cli={host.cli}
          isInstalled={status.installed}
          installCommand={status.installCommand}
          signInHint={signIn || host.signInHint}
          signInAction={signInAction}
          isBusy={isBusy}
          taskKind={task?.kind}
          task={task ? <HostTask host={host} task={task} /> : null}
          onStart={start.mutate}
        />
      ) : null}
    </Panel>
  )
}

function TerminalSignIn({
  host,
  command,
}: {
  host: CodeHost
  command: string
}) {
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      <p>Run this in your terminal, then refresh Accounts.</p>
      <code className="font-mono text-xs wrap-anywhere select-text">
        {command}
      </code>
      {host.id === "bitbucketDataCenter" ? (
        <code className="font-mono text-xs wrap-anywhere select-text">
          bkt context create NAME --host HOST --project PROJECT
        </code>
      ) : (
        <p>{host.signInHint}</p>
      )}
    </div>
  )
}
