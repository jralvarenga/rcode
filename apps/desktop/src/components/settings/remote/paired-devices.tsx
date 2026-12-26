import { MonitorSmartphone } from "lucide-react"

import { PairedDevice } from "@/components/settings/remote/paired-device"
import type { RemoteDevice } from "@/models/remote"

interface Props {
  devices: readonly RemoteDevice[]
}

/** Lists the devices that have been granted access to this computer. */
export function PairedDevices({ devices }: Props) {
  const connected = devices.filter((device) => device.isConnected).length

  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-base font-medium">Paired devices</h3>
        {devices.length > 0 && (
          <p className="font-mono text-xs text-muted-foreground">
            {connected} connected / {devices.length} paired
          </p>
        )}
      </header>
      {devices.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {devices.map((device) => (
            <PairedDevice device={device} key={device.id} />
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-3 rounded-xl border px-4 py-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <MonitorSmartphone aria-hidden="true" className="size-4" />
          </div>
          <p className="text-muted-foreground">No devices paired yet.</p>
        </div>
      )}
    </section>
  )
}
