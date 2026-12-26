import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { Laptop, Radio, Smartphone, TriangleAlert } from "lucide-react"

import { useEnableRemote } from "@/hooks/remote/use-remote"
import type { RemoteStatus } from "@/models/remote"

interface Props {
  status: RemoteStatus
}

/** Shows the host's availability and controls whether devices can connect. */
export function RemoteToggle({ status }: Props) {
  const enable = useEnableRemote()
  const { isEnabled, isRunning, hasMoved, port, name } = status
  const state = isRunning ? "Listening" : isEnabled ? "Unavailable" : "Off"
  const warning = !isRunning
    ? "Remote access couldn’t start. Turn it off and back on to retry."
    : `rcode is using port ${port} because its usual port is busy. Free the usual port, then turn remote access off and back on to reconnect existing devices.`

  return (
    <section
      aria-label="Remote host"
      className="overflow-hidden rounded-2xl border"
    >
      <div className="relative isolate flex min-h-32 flex-col justify-center gap-2 overflow-hidden border-b bg-muted/45 px-5 py-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-1/2 items-center justify-center bg-[radial-gradient(circle,var(--color-border)_1px,transparent_1px)] mask-[linear-gradient(to_right,transparent,black_45%)] bg-size-[12px_12px] @min-[27rem]:flex"
        >
          <div className="ml-6 grid size-14 place-items-center rounded-2xl border bg-card text-foreground shadow-sm">
            <Laptop className="size-6" />
          </div>
          <div
            className={cn(
              "grid h-7 w-12 place-items-center text-muted-foreground",
              isRunning && "text-watching"
            )}
          >
            <Radio className="size-5" />
          </div>
          <div className="grid size-11 place-items-center rounded-xl border bg-card text-muted-foreground shadow-sm">
            <Smartphone className="size-5" />
          </div>
        </div>
        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <span
            className={cn(
              "size-1.5 rounded-full bg-muted-foreground",
              isRunning && "bg-success",
              isEnabled && !isRunning && "bg-warning"
            )}
          />
          <span role="status">{state}</span>
        </div>
        <h3 className="text-2xl font-medium tracking-tight wrap-anywhere @min-[27rem]:max-w-[50%]">
          {name}
        </h3>
        <p className="text-muted-foreground">This computer</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <p className="max-w-96 flex-1 basis-48 leading-snug text-muted-foreground">
          Paired devices can read chats and start agents while rcode is open and
          this computer is awake.
        </p>
        <Button
          disabled={enable.isPending}
          onClick={() => enable.mutate(!isEnabled)}
          size="sm"
          variant={isEnabled ? "outline" : "default"}
        >
          {enable.isPending && <Spinner />}
          {isEnabled ? "Turn off" : "Turn on remote access"}
        </Button>
      </div>
      {isEnabled && (!isRunning || hasMoved) && (
        <p
          className="flex gap-2 border-t bg-warning/8 px-5 py-3 text-warning"
          role="status"
        >
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          {warning}
        </p>
      )}
    </section>
  )
}
