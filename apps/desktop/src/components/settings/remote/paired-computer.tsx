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
import { Monitor } from "lucide-react"
import { useState } from "react"

import {
  useForgetComputer,
  useOpenComputer,
} from "@/hooks/computers/use-computers"
import { isElsewhere } from "@/lib/host/host"
import type { Computer } from "@/models/computer"

interface Props {
  computer: Computer
}

/** A computer this one can use: open its chats here, or forget it. */
export function PairedComputer({ computer }: Props) {
  const { id, name, address, sshHost } = computer
  const open = useOpenComputer()
  const forget = useForgetComputer()
  const [isConfirming, setConfirming] = useState(false)

  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <Monitor aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name}</p>
        <p className="truncate font-mono text-xs text-muted-foreground">
          {sshHost ? `SSH · ${sshHost}` : address.replace("http://", "")}
        </p>
      </div>
      <Button
        aria-label={`Remove ${name}`}
        disabled={forget.isPending}
        onClick={() => setConfirming(true)}
        size="sm"
        variant="ghost"
      >
        Remove
      </Button>
      {/* This list is of the computer that is open, which this one may not know. */}
      {!isElsewhere() && (
        <Button
          aria-label={`Open ${name}`}
          disabled={open.isPending}
          onClick={() => open.mutate([computer])}
          size="sm"
          title={`Show ${name}’s chats in this window`}
          variant="outline"
        >
          Open
        </Button>
      )}
      <AlertDialog onOpenChange={setConfirming} open={isConfirming}>
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle>Remove this computer?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              Tasks agents handed to {name} go on there, but their answers won’t
              come back. You can add it again from this page.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false)
                forget.mutate(id)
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
