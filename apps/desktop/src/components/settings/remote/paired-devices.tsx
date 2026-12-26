import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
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
    if (isUsed) reset()
  }, [isUsed, reset])

  function start() {
    setKnown(devices.map(({ id }) => id))
    pair.mutate()
  }

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Devices</h3>
          <p className="text-muted-foreground">
            Use the T3 Code app on your phone or another computer.
          </p>
        </div>
        {isRunning && !pairing && (
          <Button
            disabled={pair.isPending}
            onClick={start}
            size="sm"
            variant="outline"
          >
            {pair.isPending && <Spinner />}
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
        <ul className="divide-y">
          {devices.map((device) => (
            <PairedDevice device={device} key={device.id} />
          ))}
        </ul>
      ) : (
        !pairing && (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
            No devices paired yet.
          </p>
        )
      )}
    </section>
  )
}
