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
import { useState } from "react"

import { useChatActions } from "@/hooks/chat/use-chat-actions"
import { changeDraft } from "@/lib/chat/drafts"
import { listActive } from "@/lib/chat/list"
import { isRunning, useChatStore } from "@/lib/chat/store"
import { closeProjectDialog } from "@/lib/projects/dialog"
import { forgetProject } from "@/lib/projects/store"
import type { ListedProject } from "@/models/project"

interface Props {
  project: ListedProject
  isOpen: boolean
}

/** Asks before taking a project off rcode. Its files are never touched. */
export function RemoveProjectDialog({ project, isOpen }: Props) {
  const { archive } = useChatActions()
  const [error, setError] = useState("")
  // As they are when it opens, archived view or not.
  const [{ chats, drafts, isWorking }] = useState(() => {
    const { chats: opened, saved, drafts } = useChatStore.getState()
    const all = { ...saved, ...opened }
    const chats = listActive(all, project.folders)
    return {
      chats,
      isWorking: chats.some(({ id }) => isRunning(opened[id])),
      drafts: Object.entries(drafts).flatMap(([id, { folder }]) =>
        !all[id] && folder && project.folders.includes(folder) ? id : []
      ),
    }
  })

  async function remove(): Promise<void> {
    try {
      if (project.isSaved) await forgetProject(project.id)
      // Listed on their own, they would bring its folder back.
      await archive(chats.map(({ id }) => id))
      // So would what wasn't sent there, which stays under Chats.
      for (const id of drafts) changeDraft(id, { folder: undefined })
      closeProjectDialog()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!next) closeProjectDialog()
      }}
      open={isOpen}
    >
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>Remove {project.name}?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            Its files stay on your computer.
            {chats.length > 0 &&
              ` Its ${chats.length === 1 ? "chat moves" : `${chats.length} chats move`} to the archive${isWorking ? ", and agents that are working stop" : ""}.`}
          </AlertDialogDescription>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => void remove()}
            variant="destructive"
          >
            Remove project
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
