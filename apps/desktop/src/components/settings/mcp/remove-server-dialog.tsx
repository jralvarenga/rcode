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

import { useRemoveMcpServer } from "@/hooks/mcp/use-mcp-servers"

interface Props {
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks before removing a server, since its secrets go with it. */
export function RemoveServerDialog({ name, open, onOpenChange }: Props) {
  const remove = useRemoveMcpServer(name)
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Agents stop getting it from rcode, and its saved secrets and sign-in
            are deleted. What your agents have in their own config stays.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onOpenChange(false)
              remove.mutate()
            }}
            variant="destructive"
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
