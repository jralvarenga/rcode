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
import { Checkbox } from "@repo/ui/components/checkbox"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { FolderGit } from "lucide-react"
import { useId, useState } from "react"

import { useWorktreeStatus } from "@/hooks/worktrees/use-worktrees"
import { endSession } from "@/lib/chat/store"
import { removeWorktree } from "@/lib/worktrees/commands"
import { worktreeName } from "@/lib/worktrees/describe"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktree: Worktree
  /** The chats that work in it, settled ones too. */
  chats: readonly ListedChat[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks before removing a worktree, and says what would be lost with it. */
export function RemoveWorktreeDialog({
  folder,
  worktree,
  chats,
  open,
  onOpenChange,
}: Props) {
  const id = useId()
  const [deletesBranch, setDeletesBranch] = useState(false)
  const { branch, path, isMissing } = worktree
  const status = useWorktreeStatus(
    open && !isMissing ? worktree.folder : undefined
  )
  const changed = status.data?.changed ?? 0
  const commits = status.data?.commits ?? 0
  const isWorking = chats.some(({ activity }) => activity)
  const losesFiles = !isWorking && changed > 0
  const remove = useMutation({
    mutationFn: async (force: boolean) => {
      // An agent left there would go on in a folder that is gone.
      for (const chat of chats) endSession(chat.id)
      await removeWorktree(folder, path, {
        force,
        deleteBranch: deletesBranch,
      })
    },
    onSuccess: () => onOpenChange(false),
  })
  // Git refused, like when a file changed since this opened.
  const isRefused = remove.isError && !remove.variables

  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (remove.isPending) return
        if (!next) {
          remove.reset()
          setDeletesBranch(false)
        }
        onOpenChange(next)
      }}
      open={open}
    >
      <AlertDialogContent className="gap-4 motion-reduce:animate-none data-[size=default]:sm:max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove worktree?</AlertDialogTitle>
          <AlertDialogDescription
            className={cn(losesFiles && "font-medium text-destructive")}
          >
            {isWorking
              ? "A chat is working here. Stop it first."
              : isMissing
                ? "Its folder is already gone."
                : losesFiles
                  ? `${changed} uncommitted ${changed === 1 ? "file" : "files"} will be lost.`
                  : "Its folder will be deleted."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-w-0 divide-y divide-border rounded-lg border text-sm">
          <p className="flex h-10 items-center gap-2.5 px-3" title={path}>
            <FolderGit
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="truncate">{worktreeName(worktree)}</span>
          </p>
          {branch && !isWorking && (
            <label
              className="flex h-10 cursor-pointer items-center gap-2.5 px-3"
              htmlFor={id}
            >
              <Checkbox
                checked={deletesBranch}
                id={id}
                onCheckedChange={(checked) =>
                  setDeletesBranch(checked === true)
                }
              />
              <span className="min-w-0 flex-1 truncate" title={branch}>
                Delete <span className="font-mono">{branch}</span>
              </span>
              {commits > 0 && (
                <span
                  className={cn(
                    "shrink-0 text-xs text-muted-foreground tabular-nums",
                    deletesBranch && "text-destructive"
                  )}
                >
                  {commits} unmerged {commits === 1 ? "commit" : "commits"}
                </span>
              )}
            </label>
          )}
        </div>
        {remove.error && (
          <p className="text-sm wrap-anywhere text-destructive" role="alert">
            {remove.error.message}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>
            Cancel
          </AlertDialogCancel>
          {/* Not the dialog's own action, which would close it on an error. */}
          <Button
            disabled={
              isWorking || remove.isPending || (!isMissing && status.isLoading)
            }
            onClick={() => remove.mutate(changed > 0 || isRefused)}
            variant="destructive"
          >
            {remove.isPending
              ? "Removing…"
              : isRefused
                ? "Remove anyway"
                : "Remove"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
