import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"

import { rotateHook } from "@/lib/workflows/hooks"

interface Props {
  workflowId: string
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks before giving a webhook a new address, since the old one stops. */
export function RotateHookDialog({
  workflowId,
  name,
  open,
  onOpenChange,
}: Props) {
  const rotate = useMutation({
    mutationFn: () => rotateHook(workflowId, name),
    onSuccess: () => onOpenChange(false),
    meta: { errorTitle: `Couldn’t change the address of “${name}”` },
  })
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>Change this webhook’s address?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            “{name}” gets a new address, and the old one stops working right
            away. Whatever sends to it needs the new one.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={rotate.isPending}>
            Cancel
          </AlertDialogCancel>
          <Button
            disabled={rotate.isPending}
            onClick={() => rotate.mutate()}
            variant="destructive"
          >
            Change address
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
