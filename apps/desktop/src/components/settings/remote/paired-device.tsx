import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import { Laptop, Smartphone } from "lucide-react"
import { useState } from "react"

import { useRemoveDevice } from "@/hooks/remote/use-remote"
import { formatMoment } from "@/lib/orchestration/schedule"
import type { RemoteDevice } from "@/models/remote"

interface Props {
  device: RemoteDevice
}

/** A device that can connect, and a way to stop it. */
export function PairedDevice({ device }: Props) {
  const { id, label, deviceType, os, canOperate, canUseTerminals } = device
  const { isConnected, lastSeenAt, isComputer, isBrowser } = device
  const remove = useRemoveDevice()
  const [isConfirming, setConfirming] = useState(false)
  const Icon =
    deviceType === "mobile" || deviceType === "tablet" ? Smartphone : Laptop
  const details = [
    os,
    isComputer ? "rcode" : undefined,
    isBrowser ? "Browser" : undefined,
    canOperate ? undefined : "Read only",
    // It paired before rcode had them, or didn't ask for them.
    canOperate && !canUseTerminals ? "Pair again for terminals" : undefined,
    isConnected ? undefined : `Last seen ${formatMoment(lastSeenAt)}`,
  ].filter(Boolean)

  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{label}</p>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {isConnected && <span className="text-success">Connected</span>}
          {details.length > 0 && <span>{details.join(" · ")}</span>}
        </div>
      </div>
      <Button
        aria-label={`Remove ${label}`}
        disabled={remove.isPending}
        onClick={() => setConfirming(true)}
        size="sm"
        variant="ghost"
      >
        Remove
      </Button>
      <AlertDialog onOpenChange={setConfirming} open={isConfirming}>
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle>Remove this device?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {label} will need a new pairing code to reconnect. Any agents it
              started will keep running.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false)
                remove.mutate(id)
              }}
              variant="destructive"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  )
}
