import { Button } from "@repo/ui/components/button"

import { HostTask } from "@/components/settings/accounts/host-task"
import { OnePasswordRow } from "@/components/settings/accounts/one-password-row"
import { Panel } from "@/components/settings/connection/panel"
import { Step } from "@/components/settings/connection/step"
import {
  useAccountTask,
  useStartAccountTask,
} from "@/hooks/accounts/use-account-tasks"
import { useIssueAccounts } from "@/hooks/issues/use-issue-accounts"
import { useMcpServers } from "@/hooks/mcp/use-mcp-servers"
import {
  describeHost,
  describeTask,
  relevantTask,
} from "@/lib/accounts/describe-host"
import { onePassword } from "@/lib/accounts/hosts"
import { trackersReading } from "@/lib/issues/accounts"
import {
  accountLabel,
  serversReading,
  useOnePassword,
} from "@/lib/secrets/one-password"
import type { HostStatus } from "@/models/accounts/connection"

interface Props {
  status: HostStatus
  isRefreshing: boolean
  onRefresh: () => void
}

/**
 * The 1Password accounts keys can be read from (FR-AG-7), or the steps that
 * connect its CLI to the app.
 */
export function OnePasswordPanel({ status, isRefreshing, onRefresh }: Props) {
  const task = relevantTask(status, useAccountTask(onePassword.id))
  const start = useStartAccountTask(onePassword.id)
  const offered = useOnePassword((state) => state.accounts)
  const { data: servers } = useMcpServers()
  const { accounts: trackers } = useIssueAccounts()
  const { accounts, installed } = status
  // One that left `op` stays, so it can be turned off.
  const gone = offered.filter(({ id }) =>
    accounts.every(({ key }) => key !== id)
  )
  const hasRows = accounts.length + gone.length > 0
  const isBusy = start.isPending || task?.status === "running"

  return (
    <Panel
      name={onePassword.name}
      title={hasRows ? "1Password accounts" : "Connect 1Password"}
      description={onePassword.note}
      message={status.message}
      status={
        task
          ? describeTask(onePassword, task)
          : describeHost(status, task).label
      }
      step={`${installed} ${task?.status} ${accounts.length} ${start.status}`}
    >
      {hasRows && (
        <ul className="flex flex-col">
          {accounts.map((account) => (
            <OnePasswordRow
              account={{
                id: account.key,
                label: accountLabel(account, accounts),
              }}
              detail={account.hostname}
              isOn={offered.some(({ id }) => id === account.key)}
              key={account.key}
              servers={serversReading(account.key, servers)}
              trackers={trackersReading(account.key, trackers)}
            />
          ))}
          {gone.map((account) => (
            <OnePasswordRow
              account={account}
              detail="op doesn’t list it anymore"
              isOn
              key={account.id}
              servers={serversReading(account.id, servers)}
              trackers={trackersReading(account.id, trackers)}
            />
          ))}
        </ul>
      )}
      {(!installed || !accounts.length) && (
        <ol className="flex flex-col">
          <Step
            number={1}
            state={installed ? "done" : "current"}
            title={
              installed ? "op is installed" : "Install op, 1Password’s CLI"
            }
            description={
              installed || task ? null : (
                <code className="font-mono text-xs wrap-anywhere select-text">
                  {status.installCommand}
                </code>
              )
            }
            action={
              installed || isBusy ? null : (
                <Button
                  aria-label="Install op"
                  onClick={() => start.mutate("install")}
                  size="sm"
                >
                  Install
                </Button>
              )
            }
          >
            {task ? <HostTask host={onePassword} task={task} /> : null}
          </Step>
          <Step
            number={2}
            state={installed ? "current" : "upcoming"}
            title="Connect it to the 1Password app"
            description={onePassword.signInHint}
            action={
              installed ? (
                <Button disabled={isRefreshing} onClick={onRefresh} size="sm">
                  Check again
                </Button>
              ) : null
            }
          >
            {null}
          </Step>
        </ol>
      )}
    </Panel>
  )
}
