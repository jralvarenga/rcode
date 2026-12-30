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

import { closeProjectDialog } from "@/lib/projects/dialog"
import { removeSyncedProject } from "@/lib/settings/sync"
import type { SyncedProject } from "@/models/synced-project"

interface Props {
  entry: SyncedProject
  isOpen: boolean
}

/** Asks before taking a project that isn't here out of the synced settings. */
export function UnsyncProjectDialog({ entry, isOpen }: Props) {
  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!next) closeProjectDialog()
      }}
      open={isOpen}
    >
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>
            Take {entry.name} out of your settings?
          </AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            Computers that have it keep it, and it stops syncing there.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              removeSyncedProject(entry.id)
              closeProjectDialog()
            }}
            variant="destructive"
          >
            Take it out
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
