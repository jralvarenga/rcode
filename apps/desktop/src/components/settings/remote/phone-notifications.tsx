import { Switch } from "@repo/ui/components/switch"
import { useId } from "react"

import { useSetPhoneNotifications } from "@/hooks/remote/use-connect"
import type { ConnectStatus } from "@/models/remote"

interface Props {
  status: ConnectStatus
}

/**
 * Agent activity on the phones of the T3 Code account (FR-RM-1). It sends some
 * of the person's work to T3, so it's a switch of its own, off at first.
 */
export function PhoneNotifications({ status }: Props) {
  const id = useId()
  const change = useSetPhoneNotifications()
  const isOn = change.isPending ? change.variables : status.phoneNotifications

  return (
    <div className="flex gap-3 border-t px-4 py-3">
      <label className="min-w-0 flex-1" htmlFor={id}>
        <span className="block font-medium">Notifications on your phone</span>
        <span
          className="block text-xs text-muted-foreground"
          id={`${id}-description`}
        >
          {status.isOn
            ? "When an agent finishes, fails or needs an answer, the T3 Code apps of your account tell you, even when they’re closed. rcode sends T3’s service each chat’s title, its project’s name, the model and what the agent is doing, and T3 has Apple or Google deliver it. Never messages, code, files or commands."
            : "Turn on T3 Connect first."}
        </span>
      </label>
      <Switch
        aria-describedby={`${id}-description`}
        checked={status.isOn && isOn}
        className="mt-0.5"
        disabled={!status.isOn || change.isPending}
        id={id}
        onCheckedChange={(checked) => change.mutate(checked)}
      />
    </div>
  )
}
