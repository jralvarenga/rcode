import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import {
  Laptop,
  Power,
  ScanLine,
  Smartphone,
  TriangleAlert,
} from "lucide-react"
import type { RefObject } from "react"

import { useServerStatus } from "@/hooks/host/use-server"
import { useEnableRemote } from "@/hooks/remote/use-remote"
import { useHost } from "@/lib/host/host"
import type { RemoteStatus } from "@/models/remote"

interface Props {
  isPairing: boolean
  onPair: () => void
  onPairComputer: () => void
  /** Only a server lets browsers in, since a window runs nothing for them. */
  onPairBrowser?: () => void
  pairButton: RefObject<HTMLButtonElement | null>
  status: RemoteStatus
}

/** Shows the host's availability, with controls for power and pairing. */
export function RemoteToggle({
  isPairing,
  onPair,
  onPairComputer,
  onPairBrowser,
  pairButton,
  status,
}: Props) {
  const enable = useEnableRemote()
  const { data: server } = useServerStatus()
  const computer = useHost((state) => state.computer)
  const goesOn = Boolean(computer) || server?.isEnabled
  const { isEnabled, isRunning, hasMoved, port, name } = status
  const state = isRunning
    ? "Ready to connect"
    : isEnabled
      ? "Unavailable"
      : "Remote access off"
  const warning = !isRunning
    ? "Remote access couldn’t start. Turn it off and back on to retry."
    : `Port ${port} is temporary. Free rcode’s usual port, then turn remote access off and back on to reconnect paired devices.`

  return (
    <section
      aria-label="Remote host"
      className="overflow-hidden rounded-2xl border bg-card shadow-xs"
    >
      <div className="relative isolate overflow-hidden bg-muted/35 px-5 py-6 @min-[27rem]:px-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-[45%] items-center justify-center overflow-hidden @min-[27rem]:flex"
        >
          <div
            className={cn(
              "absolute size-57 rounded-full border border-foreground/8 bg-foreground/2",
              isRunning && "border-watching/15 bg-watching/4"
            )}
          />
          <div
            className={cn(
              "absolute size-43 rounded-full border border-foreground/10",
              isRunning && "border-watching/20"
            )}
          />
          <div
            className={cn(
              "absolute size-29 rounded-full border border-dashed border-foreground/15",
              isRunning && "border-watching/30"
            )}
          />
          <div className="relative grid size-17 place-items-center rounded-2xl border bg-card text-foreground shadow-sm">
            <Laptop className="size-8" strokeWidth={1.5} />
            <div
              className={cn(
                "absolute -right-6 -bottom-2 grid size-9 place-items-center rounded-xl border bg-card text-muted-foreground shadow-sm",
                isRunning && "text-watching"
              )}
            >
              <Smartphone className="size-4.5" strokeWidth={1.75} />
            </div>
          </div>
        </div>
        <div className="flex flex-col items-start gap-3 @min-[27rem]:max-w-[58%]">
          <p
            className="inline-flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground"
            role="status"
          >
            <span
              className={cn(
                "size-1.5 rounded-full bg-muted-foreground",
                isRunning && "bg-success",
                isEnabled && !isRunning && "bg-warning"
              )}
            />
            {state}
          </p>
          <h3 className="text-3xl leading-tight font-medium tracking-tight wrap-anywhere">
            {name}
          </h3>
          <p className="text-sm/5 text-muted-foreground">
            {computer ? "The computer you’re using" : "This computer"}
          </p>
          {isRunning && (
            <div className="mt-1 flex flex-wrap gap-2">
              <Button
                disabled={isPairing || enable.isPending}
                onClick={onPair}
                ref={pairButton}
              >
                {isPairing ? <Spinner /> : <ScanLine />}
                Pair a device
              </Button>
              <Button
                disabled={isPairing || enable.isPending}
                onClick={onPairComputer}
                variant="outline"
              >
                Pair a computer
              </Button>
              {onPairBrowser && (
                <Button
                  disabled={isPairing || enable.isPending}
                  onClick={onPairBrowser}
                  variant="outline"
                >
                  Pair a browser
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t px-5 py-3 @min-[27rem]:px-6">
        <p className="max-w-80 flex-1 basis-52 text-xs leading-relaxed text-muted-foreground">
          Paired devices can read chats, run agents and use terminals while{" "}
          {goesOn
            ? "the computer is on and awake, also without the app."
            : "rcode is open and this computer is awake."}
        </p>
        <Button
          disabled={enable.isPending}
          onClick={() => enable.mutate(!isEnabled)}
          size="sm"
          variant={isRunning ? "ghost" : "default"}
        >
          {enable.isPending ? <Spinner /> : <Power />}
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
