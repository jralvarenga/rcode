import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { OneTimeCode } from "@/components/settings/accounts/one-time-code"
import { CommandLog } from "@/components/settings/connection/command-log"
import {
  useCancelAccountTask,
  useDismissAccountTask,
} from "@/hooks/accounts/use-account-tasks"
import { useOpenSignIn } from "@/hooks/accounts/use-open-sign-in"
import { useScrollIntoView } from "@/hooks/use-scroll-into-view"
import { describeTask } from "@/lib/accounts/describe-host"
import type { CodeHost } from "@/lib/accounts/hosts"
import type { AccountTask } from "@/models/accounts/connection"

interface Props {
  host: CodeHost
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
      <p
        className={cn(
          "text-muted-foreground",
          task.status === "failed" && "text-destructive"
        )}
      >
        {describeTask(host, task)}
      </p>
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
      {cancel.error || signIn.error ? (
        <p role="alert" className="text-destructive">
          {(cancel.error ?? signIn.error)?.message}
        </p>
      ) : null}
    </div>
  )
}
