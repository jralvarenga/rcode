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
  const { id, label, deviceType, os, canOperate } = device
  const { isConnected, lastSeenAt } = device
  const remove = useRemoveDevice()
  const [isConfirming, setConfirming] = useState(false)
  const Icon =
    deviceType === "mobile" || deviceType === "tablet" ? Smartphone : Laptop
  const details = [
    os,
    canOperate ? undefined : "Only reads",
    isConnected ? "Connected" : `Last seen ${formatMoment(lastSeenAt)}`,
  ].filter(Boolean)

  return (
    <li className="flex min-h-16 items-center gap-3 py-3">
      <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{label}</p>
        <p className="truncate text-muted-foreground">{details.join(" · ")}</p>
      </div>
      <Button
        aria-label={`Remove ${label}`}
        disabled={remove.isPending}
        onClick={() => setConfirming(true)}
        size="sm"
        variant="outline"
      >
        Remove
      </Button>
      <AlertDialog onOpenChange={setConfirming} open={isConfirming}>
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle>Remove this device?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {label} is disconnected now, and needs a new code to come back.
              What it started goes on.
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
