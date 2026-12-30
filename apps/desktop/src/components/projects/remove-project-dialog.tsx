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
import { Checkbox } from "@repo/ui/components/checkbox"
import { useId, useState } from "react"

import { useChatActions } from "@/hooks/chat/use-chat-actions"
import { useIsSyncing } from "@/hooks/settings/use-synced-projects"
import { changeDraft } from "@/lib/chat/drafts"
import { listActive } from "@/lib/chat/list"
import { isRunning, useChatStore } from "@/lib/chat/store"
import { showError } from "@/lib/errors"
import { closeProjectDialog } from "@/lib/projects/dialog"
import { forgetProject } from "@/lib/projects/store"
import { removeSyncedProject, useSettingsSync } from "@/lib/settings/sync"
import type { ListedProject } from "@/models/project"

interface Props {
  project: ListedProject
  isOpen: boolean
}

/** Asks before taking a project off rcode. Its files are never touched. */
export function RemoveProjectDialog({ project, isOpen }: Props) {
  const id = useId()
  const { archive } = useChatActions()
  const isSyncing = useIsSyncing()
  const linkedId = useSettingsSync(({ linkedProjects }) =>
    Object.keys(linkedProjects).find(
      (key) => linkedProjects[key]?.projectId === project.id
    )
  )
  const entryId = isSyncing ? linkedId : undefined
  const [isEverywhere, setEverywhere] = useState(true)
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
      if (entryId && isEverywhere) removeSyncedProject(entryId)
      // Listed on their own, they would bring its folder back.
      await archive(chats.map(({ id }) => id))
      // So would what wasn't sent there, which stays under Chats.
      for (const id of drafts) changeDraft(id, { folder: undefined })
      closeProjectDialog()
    } catch (error) {
      showError(error, `Couldn’t remove ${project.name}`)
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
        </AlertDialogHeader>
        {entryId && (
          <div className="flex gap-3">
            <Checkbox
              aria-describedby={`${id}-description`}
              checked={isEverywhere}
              className="mt-0.5"
              id={id}
              onCheckedChange={(checked) => setEverywhere(checked === true)}
            />
            <label className="flex-1 text-sm" htmlFor={id}>
              <span className="block font-medium">
                Take it out of your synced settings
              </span>
              <span
                className="block text-muted-foreground"
                id={`${id}-description`}
              >
                Computers that have it keep it. Otherwise it stays listed here,
                to fetch again.
              </span>
            </label>
          </div>
        )}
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
