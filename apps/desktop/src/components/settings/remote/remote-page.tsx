import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect, useRef, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { ComputerLink } from "@/components/settings/remote/computer-link"
import { Computers } from "@/components/settings/remote/computers"
import { ConnectPanel } from "@/components/settings/remote/connect-panel"
import { PairedDevices } from "@/components/settings/remote/paired-devices"
import { PairingCode } from "@/components/settings/remote/pairing-code"
import { RemoteToggle } from "@/components/settings/remote/remote-toggle"
import { ServerPanel } from "@/components/settings/remote/server-panel"
import { SharedChats } from "@/components/settings/remote/shared-chats"
import {
  type PairingKind,
  usePairDevice,
  useRemoteStatus,
} from "@/hooks/remote/use-remote"
import { useHost } from "@/lib/host/host"
import type { RemotePairing } from "@/models/remote"

/** Lets other devices and computers use this rcode, also without the app. */
export function RemotePage() {
  const { data: status, isError, refetch } = useRemoteStatus()

  const isHere = useHost((state) => !state.computer)
  const hasServer = useHost((state) => state.status === "server")
  const pair = usePairDevice()
  const trigger = useRef<HTMLButtonElement>(null)
  const [known, setKnown] = useState<readonly string[]>([])
  const isUsed = status?.devices.some(({ id }) => !known.includes(id))
  const { reset } = pair
  const [kind, setKind] = useState<PairingKind>("device")
  const [pairing, setPairing] = useState<RemotePairing>()

  useEffect(() => {
    if (isUsed || status?.isRunning === false) {
      setPairing(undefined)
      reset()
    }
  }, [isUsed, reset, status?.isRunning])

  function closePairing(): void {
    setPairing(undefined)
    reset()
  }

  function startPairing(kind: PairingKind): void {
    if (!status?.isRunning) return
    setKnown(status.devices.map(({ id }) => id))
    setKind(kind)
    pair.mutate(kind, { onSuccess: setPairing })
  }

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Remote access only works in the desktop app.
      </p>
    )
  }
  if (!status) {
    return isError ? (
      <LoadFailed refetch={refetch} title="Couldn’t read remote access">
        Remote access isn’t available right now.
      </LoadFailed>
    ) : (
      <Skeleton className="h-56 max-w-2xl rounded-xl" />
    )
  }
  return (
    <div className="@container flex max-w-2xl flex-col gap-7">
      <RemoteToggle
        isPairing={pair.isPending}
        onPair={() => startPairing("device")}
        onPairBrowser={hasServer ? () => startPairing("browser") : undefined}
        onPairComputer={() => startPairing("computer")}
        pairButton={trigger}
        status={status}
      />
      <PairedDevices devices={status.devices} />
      <ConnectPanel />
      <SharedChats />
      {/* It's about this computer, not the one that is open. */}
      {isHere && <ServerPanel />}
      <Computers />
      {pairing && kind === "computer" && (
        <ComputerLink
          isOpen={status.isRunning && !isUsed}
          isRenewing={pair.isPending}
          onClose={closePairing}
          onRenew={() => startPairing("computer")}
          pairing={pairing}
        />
      )}
      {pairing && kind !== "computer" && (
        <PairingCode
          isForBrowser={kind === "browser"}
          isOpen={status.isRunning && !isUsed}
          isRenewing={pair.isPending}
          onClose={closePairing}
          onRenew={() => startPairing(kind)}
          pairing={pairing}
          returnFocus={trigger}
        />
      )}
    </div>
  )
}
