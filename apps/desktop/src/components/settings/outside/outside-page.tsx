import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"

import { LoadFailed } from "@/components/load-failed"
import { ConnectedAgents } from "@/components/settings/outside/connected-agents"
import { OutsideSwitch } from "@/components/settings/outside/outside-switch"
import { SetupSteps } from "@/components/settings/outside/setup-steps"
import { WaitingSignIns } from "@/components/settings/outside/waiting-sign-ins"
import { useOutsideStatus } from "@/hooks/outside/use-outside"

/** Lets agents outside rcode read and start its chats over MCP (FR-OR-9). */
export function OutsidePage() {
  const { data: status, isError, refetch } = useOutsideStatus()

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Other apps can only be let in from the desktop app.
      </p>
    )
  }
  if (!status) {
    return isError ? (
      <LoadFailed
        refetch={refetch}
        title="Couldn’t read the apps that use rcode"
      >
        The apps that use rcode can’t be read right now.
      </LoadFailed>
    ) : (
      <Skeleton className="h-56 max-w-2xl rounded-xl" />
    )
  }
  return (
    <div className="@container flex max-w-2xl flex-col gap-9">
      {status.waiting.length > 0 && <WaitingSignIns waiting={status.waiting} />}
      <OutsideSwitch status={status} />
      {status.isRunning && <SetupSteps status={status} />}
      <ConnectedAgents agents={status.agents} />
    </div>
  )
}
