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
import { useMutation, useQuery } from "@tanstack/react-query"

import type { CheckpointState } from "@/lib/chat/checkpoints"
import { findCheckpoint, rewind } from "@/lib/chat/rewind"
import { toTitle } from "@/lib/chat/store"
import { refreshGit } from "@/lib/git/refresh"
import type { ChatTurn, Conversation } from "@/models/chat"

/** What happens to the files, or why they can't go back. */
const fileNotes: Record<CheckpointState, string> = {
  ready:
    "Rewinding files too puts the worktree back as it was then, your own edits included. Commits and ignored files stay.",
  mainCheckout:
    "Files stay as they are: they can only go back in a chat with its own worktree.",
  shared: "Files stay as they are, since another chat works in this worktree.",
  missing:
    "Files stay as they are, since there’s no copy from before this message.",
}

interface Props {
  chat: Conversation
  /** The message to go back to. The dialog is open while there is one. */
  turn: ChatTurn | undefined
  onClose: () => void
  /** Called once the message is back in the composer. */
  onRewound: () => void
}

/** Asks before going back to a message, and whether the files go back too. */
export function RewindDialog({ chat, turn, onClose, onRewound }: Props) {
  const turnId = turn?.id
  const checkpoint = useQuery({
    queryKey: ["checkpoint", chat.id, turnId],
    queryFn: () => findCheckpoint(chat, turnId ?? ""),
    enabled: turnId !== undefined,
    // Another chat can have started there since.
    gcTime: 0,
    staleTime: 0,
    meta: { errorTitle: "Couldn’t check the worktree" },
  })
  const goBack = useMutation({
    mutationFn: async (rewindsFiles: boolean) => {
      if (turnId) await rewind(chat.id, turnId, rewindsFiles)
    },
    onSuccess: (_, rewindsFiles) => {
      if (rewindsFiles && chat.worktree) {
        refreshGit(chat.worktree, chat.folder ?? chat.worktree)
      }
      onClose()
      // The dialog gives the focus back as it closes.
      setTimeout(onRewound, 0)
    },
    meta: { errorTitle: "Couldn’t rewind the chat" },
  })
  const { isPending, variables: withFiles } = goBack
  const canRewindFiles = checkpoint.data === "ready"

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open && !isPending) onClose()
      }}
      open={turn !== undefined}
    >
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>Rewind to before this message?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            {turn?.prompt && `“${toTitle(turn.prompt)}” `}goes back to the
            composer, and everything after it leaves the chat.
          </AlertDialogDescription>
          <AlertDialogDescription aria-live="polite">
            {checkpoint.data && fileNotes[checkpoint.data]}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          {/* Not the dialog's own action, which would close it on an error. */}
          <Button
            disabled={isPending || !canRewindFiles}
            onClick={() => goBack.mutate(true)}
            variant="destructive"
          >
            {isPending && withFiles ? "Rewinding…" : "Rewind files too"}
          </Button>
          <Button disabled={isPending} onClick={() => goBack.mutate(false)}>
            {isPending && !withFiles ? "Rewinding…" : "Rewind and keep files"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
