import { useEffect } from "react"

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
  const task = relevantTask(status, useAccountTask(host.id))
  const start = useStartAccountTask(host.id)
  const { accounts } = status
  const isConnected = accounts.length > 0
  const isChanging = useIsChangingAccount(host.id)
  const isBusy = start.isPending || isChanging || task?.status === "running"
  const { reset } = start

  // An error about the last attempt says nothing about a newer status.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs per status
  useEffect(() => reset(), [status, reset])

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
      error={start.error?.message}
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
          <AddAccount
            host={host}
            accounts={accounts}
            task={task}
            isBusy={isBusy}
            onSignIn={() => start.mutate("signIn")}
          />
        </div>
      ) : (
        <ConnectSteps
          name={host.name}
          cli={host.cli}
          isInstalled={status.installed}
          installCommand={status.installCommand}
          signInHint={host.signInHint}
          isBusy={isBusy}
          taskKind={task?.kind}
          task={task ? <HostTask host={host} task={task} /> : null}
          onStart={start.mutate}
        />
      )}
    </Panel>
  )
}
