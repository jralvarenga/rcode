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

import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

/** Asks before deleting a chat, and says what goes with it. */
export function DeleteChatDialog({
  chat,
  open,
  onOpenChange,
  onConfirm,
}: Props) {
  const what = chat.isUnsent ? "draft" : "chat"
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>Delete this {what}?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            “{chat.title}” and its attachments will be deleted for good.{" "}
            {chat.isUnsent
              ? null
              : chat.worktree
                ? "Its worktree stays, with the files in it. You can remove it from the project’s page."
                : chat.folder
                  ? "The files in your project stay as they are."
                  : "So will any files the agent made in this chat’s own folder."}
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
            Delete {what}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
