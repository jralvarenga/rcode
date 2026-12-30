import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { useState } from "react"

import { CloneProgress } from "@/components/projects/clone-progress"
import { FetchProjectDialog } from "@/components/projects/fetch-project-dialog"
import { FolderList } from "@/components/projects/folder-list"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ProjectSource } from "@/components/projects/project-source"
import { RemoveProjectDialog } from "@/components/projects/remove-project-dialog"
import { SyncProject } from "@/components/projects/sync-project"
import { UnsyncProjectDialog } from "@/components/projects/unsync-project-dialog"
import { useProjectForm } from "@/hooks/projects/use-project-form"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { closeProjectDialog, useProjectDialog } from "@/lib/projects/dialog"
import type { ListedProject } from "@/models/project"

/** The project dialogs, over whatever page asked for one. */
export function ProjectDialogs() {
  const { target, visit } = useProjectDialog()
  // Keeps the last one on screen while it animates out.
  const [last, setLast] = useState(target)
  if (target && target !== last) setLast(target)
  if (!last) return null
  const isOpen = target !== undefined
  if (last.kind === "remove") {
    return (
      <RemoveProjectDialog isOpen={isOpen} key={visit} project={last.project} />
    )
  }
  if (last.kind === "fetch") {
    return (
      <FetchProjectDialog
        entry={last.entry}
        isOpen={isOpen}
        key={visit}
        missing={last.missing ?? last.entry.repositories}
        project={last.project}
      />
    )
  }
  if (last.kind === "unsync") {
    return (
      <UnsyncProjectDialog entry={last.entry} isOpen={isOpen} key={visit} />
    )
  }
  return (
    <ProjectDialog
      isOpen={isOpen}
      key={visit}
      project={last.kind === "edit" ? last.project : undefined}
    />
  )
}

interface Props {
  /** Missing to create one. */
  project: ListedProject | undefined
  isOpen: boolean
}

/** Creates a project, or changes its name and folders. */
function ProjectDialog({ project, isOpen }: Props) {
  const startChat = useStartChat()
  const form = useProjectForm(project, (saved) => {
    closeProjectDialog()
    // A new project is ready for its first message.
    if (!project) void startChat(saved.folders[0])
  })
  const action = project ? "Save" : "Create project"

  return (
    <Dialog
      dismissible={!form.isBusy}
      onOpenChange={(next) => {
        if (next) return
        form.cancel()
        closeProjectDialog()
      }}
      open={isOpen}
    >
      <DialogContent
        className="max-w-[min(34rem,calc(100vw-4rem))] gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[min(34rem,calc(100vw-4rem))]"
        initialFocus="#project-name"
      >
        <form
          className="flex max-h-[calc(100svh-4rem)] flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            void form.submit()
          }}
        >
          <div className="min-h-0 scroll-fade overflow-y-auto px-6 pt-6 pb-6">
            <header className="flex flex-col gap-2 pr-10">
              <DialogTitle className="text-base">
                {project ? "Edit project" : "New project"}
              </DialogTitle>
              <DialogDescription>
                {project
                  ? "Its files and chats stay as they are."
                  : "A home for your code and every chat about it."}
              </DialogDescription>
            </header>
            <fieldset disabled={form.isBusy} inert={form.isBusy}>
              <div className="flex flex-col items-center gap-3 pt-8 pb-9">
                <span className="flex size-18 items-center justify-center rounded-2xl bg-muted/70">
                  <ProjectGlyph
                    className="size-10"
                    project={{
                      name: form.name.trim() || form.suggestedName,
                      folders: form.shownFolders,
                    }}
                  />
                </span>
                <Input
                  aria-label="Project name"
                  autoComplete="off"
                  className="h-10 border-0 bg-transparent text-center font-heading text-2xl font-medium shadow-none placeholder:text-muted-foreground/60 focus-visible:ring-0 md:text-2xl dark:bg-transparent"
                  id="project-name"
                  maxLength={form.isBusy ? undefined : 500}
                  onChange={(event) =>
                    form.changeName(event.currentTarget.value)
                  }
                  placeholder={form.suggestedName || "Name your project"}
                  spellCheck={false}
                  value={form.name}
                />
              </div>
              {project ? (
                <div className="flex flex-col gap-2">
                  <span className="font-medium">Folders</span>
                  <FolderList
                    folders={form.folders}
                    onAdd={form.addFolders}
                    onRemove={form.removeFolder}
                  />
                </div>
              ) : (
                <ProjectSource form={form} />
              )}
              <SyncProject form={form} />
            </fieldset>
          </div>
          <footer className="flex min-h-17 shrink-0 items-center justify-end gap-4 border-t px-6 py-4">
            {form.isBusy && form.source === "clone" && (
              <CloneProgress line={form.progress ?? ""} />
            )}
            {form.isBusy && form.source === "clone" ? (
              <Button onClick={form.cancel} type="button" variant="outline">
                Cancel
              </Button>
            ) : (
              <Button disabled={!form.canSubmit} type="submit">
                {action}
              </Button>
            )}
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
