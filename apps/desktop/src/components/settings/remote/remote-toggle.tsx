import { Checkbox } from "@repo/ui/components/checkbox"
import { useId } from "react"

import { useEnableRemote } from "@/hooks/remote/use-remote"
import type { RemoteStatus } from "@/models/remote"

interface Props {
  status: RemoteStatus
}

/** Turns remote access on, and says when paired devices can't find rcode. */
export function RemoteToggle({ status }: Props) {
  const id = useId()
  const enable = useEnableRemote()
  const { isEnabled, isRunning, hasMoved, port } = status

  return (
    <section className="flex flex-col gap-3">
      <div className="flex gap-3 py-1">
        <Checkbox
          aria-describedby={`${id}-description`}
          checked={enable.isPending ? enable.variables : isEnabled}
          className="mt-1"
          disabled={enable.isPending}
          id={id}
          onCheckedChange={(checked) => enable.mutate(checked === true)}
        />
        <label className="flex-1" htmlFor={id}>
          <span className="block font-medium">Let paired devices connect</span>
          <span
            className="block text-muted-foreground"
            id={`${id}-description`}
          >
            They see your chats and can start agents here, so only pair your
            own. It works while rcode is open and this computer is awake.
          </span>
        </label>
      </div>
      {isEnabled && !isRunning ? (
        <p className="text-warning" role="status">
          rcode isn’t listening yet. Turn this off and on to try again.
        </p>
      ) : isEnabled && hasMoved ? (
        <p className="text-warning" role="status">
          Another app took rcode’s port, so it’s on {port} for now and paired
          devices can’t find it. Quit the other app, then turn this off and on.
        </p>
      ) : null}
    </section>
  )
}
