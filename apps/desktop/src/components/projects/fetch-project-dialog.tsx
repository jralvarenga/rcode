import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { useNavigate } from "@tanstack/react-router"

import { CloneProgress } from "@/components/projects/clone-progress"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { RemoteRow } from "@/components/projects/remote-row"
import { useFetchProject } from "@/hooks/projects/use-fetch-project"
import { relativePath } from "@/lib/chat/workspaces"
import { closeProjectDialog } from "@/lib/projects/dialog"
import type { Project } from "@/models/project"
import type { ProjectRemote, SyncedProject } from "@/models/synced-project"

interface Props {
  entry: SyncedProject
  /** Missing when none of it is on this computer. */
  project: Project | undefined
  /** What of it isn't here. */
  missing: readonly ProjectRemote[]
  isOpen: boolean
}

/** Clones what isn't here of a synced project, or finds it on the computer. */
export function FetchProjectDialog({ entry, project, missing, isOpen }: Props) {
  const navigate = useNavigate()
  const form = useFetchProject({
    entry,
    project,
    missing,
    onFetched: ({ id }) => {
      closeProjectDialog()
      void navigate({ to: "/projects/$projectId", params: { projectId: id } })
    },
  })

  return (
    <Dialog
      dismissible={!form.isBusy}
      onOpenChange={(next) => {
        if (!next) closeProjectDialog()
      }}
      open={isOpen}
    >
      <DialogContent
        className="flex max-h-[calc(100svh-4rem)] max-w-[min(30rem,calc(100vw-4rem))] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[min(30rem,calc(100vw-4rem))]"
        initialFocus="#fetch-project"
      >
        <div className="flex min-h-0 scroll-fade flex-col gap-5 overflow-y-auto p-6">
          <header className="flex items-center gap-4 pr-8">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted/60">
              <ProjectGlyph
                className="size-6"
                project={{ ...entry, folders: [] }}
              />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <DialogTitle className="truncate text-base">
                {entry.name}
              </DialogTitle>
              <DialogDescription>
                {project
                  ? "Part of it isn’t on this computer."
                  : "It isn’t on this computer yet."}
              </DialogDescription>
            </div>
          </header>
          <ul
            aria-label="Repositories"
            className="shrink-0 divide-y overflow-hidden rounded-xl border bg-muted/30"
          >
            {missing.map((remote) => (
              <RemoteRow key={`${remote.url}:${remote.path}`} remote={remote} />
            ))}
          </ul>
          <p className="flex items-center gap-1 text-sm text-muted-foreground">
            <span className="min-w-0 truncate" title={form.parent}>
              Clones to{" "}
              <span className="font-mono text-xs">
                {relativePath(form.parent, undefined)}
              </span>
            </span>
            <Button
              className="h-auto shrink-0 px-1 font-normal text-foreground"
              disabled={form.isBusy}
              onClick={form.changeParent}
              size="xs"
              variant="link"
            >
              Change
            </Button>
          </p>
        </div>
        <footer className="flex min-h-17 shrink-0 items-center justify-end gap-3 border-t px-6 py-4">
          {form.isFetching ? (
            <>
              <CloneProgress line={form.progress} />
              <Button onClick={form.cancel} variant="outline">
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={form.isBusy}
                onClick={form.useFolder}
                variant="outline"
              >
                Use a folder…
              </Button>
              <Button
                disabled={form.isBusy || !form.parent}
                id="fetch-project"
                onClick={form.fetch}
              >
                Fetch
              </Button>
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  )
}
