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

import { lastListed } from "@/lib/terminal/queries"
import { answerClose, useTerminalStore } from "@/lib/terminal/store"

/** Asks before closing a terminal that would end what runs in it. */
export function CloseTerminalDialog() {
  const closing = useTerminalStore((state) => state.closing)
  const command = closing && lastListed(closing)?.command

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) answerClose(false)
      }}
      open={closing !== undefined}
    >
      <AlertDialogContent className="sm:max-w-96">
        <AlertDialogHeader>
          <AlertDialogTitle>Close this terminal?</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {command ? (
              <>
                <span className="font-mono text-foreground">
                  {command.length > 80 ? `${command.slice(0, 80)}…` : command}
                </span>{" "}
                is still running and will be stopped.
              </>
            ) : (
              "What runs in it will be stopped."
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button onClick={() => answerClose(true)} variant="destructive">
            Close terminal
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
