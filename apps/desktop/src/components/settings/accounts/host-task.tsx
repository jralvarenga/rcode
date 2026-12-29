import { Button } from "@repo/ui/components/button"
import { ErrorDetails } from "@/components/error-details"
import { OneTimeCode } from "@/components/settings/accounts/one-time-code"
import { CommandLog } from "@/components/settings/connection/command-log"
import {
  useCancelAccountTask,
  useDismissAccountTask,
} from "@/hooks/accounts/use-account-tasks"
import { useOpenSignIn } from "@/hooks/accounts/use-open-sign-in"
import { useScrollIntoView } from "@/hooks/use-scroll-into-view"
import { describeTask, taskErrorTitle } from "@/lib/accounts/describe-host"
import type { AccountHost } from "@/lib/accounts/hosts"
import type { AccountTask } from "@/models/accounts/connection"

interface Props {
  host: AccountHost
  task: AccountTask
}

/** What a host's command is doing, what it needs, or why it stopped. */
export function HostTask({ host, task }: Props) {
  const cancel = useCancelAccountTask(host.id)
  const dismiss = useDismissAccountTask(host.id)
  const signIn = useOpenSignIn(task)
  const isRunning = task.status === "running"
  const isSigningIn = isRunning && task.kind === "signIn"
  const code = isSigningIn ? task.code : null
  const taskRef = useScrollIntoView(`${task.status} ${task.url} ${code}`)

  return (
    <div ref={taskRef} className="flex scroll-my-8 flex-col gap-4">
      {task.status === "failed" ? (
        <p className="flex items-center gap-1.5 text-muted-foreground">
          This didn’t finish.
          <ErrorDetails
            message={describeTask(host, task)}
            title={taskErrorTitle(host, task.kind)}
          />
        </p>
      ) : (
        <p className="text-muted-foreground">{describeTask(host, task)}</p>
      )}
      {code ? <OneTimeCode code={code} /> : null}
      {/* Signing in has its own controls. The log is for the rest. */}
      {isSigningIn ? null : (
        <CommandLog command={task.command} output={task.output} />
      )}
      <div className="flex gap-2">
        {isSigningIn && task.url ? (
          <Button
            size="sm"
            disabled={signIn.isPending}
            onClick={() => signIn.mutate()}
          >
            {code ? `Copy code and open ${host.name}` : "Open sign-in page"}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant={isSigningIn ? "ghost" : "outline"}
          disabled={isRunning && cancel.isPending}
          onClick={() => (isRunning ? cancel.mutate() : dismiss())}
        >
          {isRunning ? "Cancel" : "Dismiss"}
        </Button>
      </div>
    </div>
  )
}
