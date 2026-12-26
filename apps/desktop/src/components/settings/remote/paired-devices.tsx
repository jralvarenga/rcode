import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { MonitorSmartphone, ScanLine } from "lucide-react"
import { useEffect, useState } from "react"

import { PairedDevice } from "@/components/settings/remote/paired-device"
import { PairingCode } from "@/components/settings/remote/pairing-code"
import { usePairDevice } from "@/hooks/remote/use-remote"
import type { RemoteStatus } from "@/models/remote"

interface Props {
  status: RemoteStatus
}

/** The devices that can connect, and the code that adds one. */
export function PairedDevices({ status }: Props) {
  const { devices, isRunning } = status
  const pair = usePairDevice()
  const [known, setKnown] = useState<readonly string[]>([])
  // The code works once, so a new device means it was used.
  const isUsed = devices.some(({ id }) => !known.includes(id))
  const pairing = isRunning && !isUsed ? pair.data : undefined
  const { reset } = pair

  // Or it would come back once that device is removed.
  useEffect(() => {
    if (isUsed || !isRunning) reset()
  }, [isRunning, isUsed, reset])

  function start() {
    setKnown(devices.map(({ id }) => id))
    pair.mutate()
  }

  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-medium">
          Paired devices{" "}
          <span className="ml-1.5 font-mono text-xs text-muted-foreground">
            {devices.length}
          </span>
        </h3>
        {isRunning && !pairing && (
          <Button disabled={pair.isPending} onClick={start} size="sm">
            {pair.isPending ? <Spinner /> : <ScanLine />}
            Pair a device
          </Button>
        )}
      </header>
      {pairing && (
        <PairingCode
          isRenewing={pair.isPending}
          onClose={reset}
          onRenew={start}
          pairing={pairing}
        />
      )}
      {devices.length ? (
        <ul className="divide-y rounded-xl border">
          {devices.map((device) => (
            <PairedDevice device={device} key={device.id} />
          ))}
        </ul>
      ) : (
        !pairing && (
          <div className="flex items-center gap-3 rounded-xl border px-4 py-4">
            <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
              <MonitorSmartphone aria-hidden="true" className="size-5" />
            </div>
            <div>
              <p className="font-medium">No devices paired</p>
              <p className="text-muted-foreground">
                {isRunning
                  ? "Pair T3 Code on your phone or another computer."
                  : "Turn on remote access to pair a device."}
              </p>
            </div>
          </div>
        )
      )}
    </section>
  )
}
