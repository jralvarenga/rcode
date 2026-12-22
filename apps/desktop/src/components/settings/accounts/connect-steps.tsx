import { Button } from "@repo/ui/components/button"
import { HostTask } from "@/components/settings/accounts/host-task"
import { Step } from "@/components/settings/connection/step"
import type { CodeHost } from "@/lib/accounts/hosts"
import type {
  AccountTask,
  AccountTaskKind,
  HostStatus,
} from "@/models/accounts/connection"

interface Props {
  host: CodeHost
  status: HostStatus
  task: AccountTask | undefined
  isBusy: boolean
  onStart: (kind: AccountTaskKind) => void
}

/** The way to a first account: install the CLI, then sign in to it. */
export function ConnectSteps({ host, status, task, isBusy, onStart }: Props) {
  const { installed, installCommand } = status

  return (
    <ol className="flex flex-col">
      <Step
        number={1}
        state={installed ? "done" : "current"}
        title={installed ? `${host.cli} is installed` : `Install ${host.cli}`}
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
              aria-label={`Install ${host.cli}`}
              onClick={() => onStart("install")}
            >
              Install
            </Button>
          )
        }
      >
        {task?.kind === "install" ? <HostTask host={host} task={task} /> : null}
      </Step>
      <Step
        number={2}
        state={installed ? "current" : "upcoming"}
        title={`Sign in to ${host.name}`}
        description={task?.kind === "signIn" ? null : host.signInHint}
        action={
          installed && !isBusy ? (
            <Button
              size="sm"
              aria-label={`Sign in to ${host.name}`}
              onClick={() => onStart("signIn")}
            >
              Sign in
            </Button>
          ) : null
        }
      >
        {task?.kind === "signIn" ? <HostTask host={host} task={task} /> : null}
      </Step>
    </ol>
  )
}
