import { Switch } from "@repo/ui/components/switch"

import { useEnableOutside } from "@/hooks/outside/use-outside"
import type { OutsideStatus } from "@/models/outside"

interface Props {
  status: OutsideStatus
}

/** Whether apps outside rcode can connect. */
export function OutsideSwitch({ status: { isEnabled, isRunning } }: Props) {
  const enable = useEnableOutside()
  const detail = isRunning
    ? "On. Each app still needs your approval to sign in."
    : isEnabled
      ? "rcode couldn’t start listening. Turn it off and on again."
      : "Off. No app can connect, and signed-in ones wait."

  return (
    <div className="flex items-center gap-6 border-y py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h3 className="font-medium">Let apps connect</h3>
        <p
          className={
            isEnabled && !isRunning ? "text-warning" : "text-muted-foreground"
          }
          role="status"
        >
          {detail}
        </p>
      </div>
      <Switch
        aria-label="Let apps connect"
        checked={isEnabled}
        disabled={enable.isPending}
        onCheckedChange={(checked) => enable.mutate(checked)}
      />
    </div>
  )
}
