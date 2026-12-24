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

interface Props {
  count: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

/** Asks before deleting every archived chat, and says what goes with them. */
export function DeleteArchivedDialog({
  count,
  open,
  onOpenChange,
  onConfirm,
}: Props) {
  const chats = count === 1 ? "chat" : `${count} chats`
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete {count === 1 ? "the archived chat" : `all ${chats}`}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Their messages and attachments will be deleted for good, and so will
            any files agents made in a chat’s own folder. The files in your
            projects stay as they are.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onOpenChange(false)
              onConfirm()
            }}
            variant="destructive"
          >
            Delete {chats}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
