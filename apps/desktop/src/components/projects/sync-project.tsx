import { Switch } from "@repo/ui/components/switch"
import { TriangleAlert } from "lucide-react"
import { useId } from "react"

import type { ProjectForm } from "@/hooks/projects/use-project-form"
import { useIsSyncing, useRemotes } from "@/hooks/settings/use-synced-projects"
import { folderName } from "@/lib/chat/workspaces"

interface Props {
  form: ProjectForm
}

/** Whether a project goes in the synced settings, and what of it can't. */
export function SyncProject({ form }: Props) {
  const id = useId()
  const isSyncing = useIsSyncing()
  const folders = form.source === "folders" ? form.folders : []
  const remotes = useRemotes(folders)
  if (!isSyncing) return null
  const left = folders.filter((folder) => remotes?.[folder] === null)
  const names = left.map((folder) => `“${folderName(folder)}”`).join(", ")

  return (
    <div className="flex flex-col gap-3 pt-6">
      <div className="flex items-center gap-4">
        <label className="min-w-0 flex-1" htmlFor={id}>
          <span className="block font-medium">Sync this project</span>
          <span className="block text-muted-foreground" id={`${id}-detail`}>
            Lists it on your other computers, to fetch from its Git remote.
          </span>
        </label>
        <Switch
          aria-describedby={`${id}-detail`}
          checked={form.isSynced}
          id={id}
          onCheckedChange={form.changeSynced}
        />
      </div>
      {form.isSynced && left.length > 0 && (
        <p className="flex gap-2 text-muted-foreground" role="status">
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <span className="min-w-0 wrap-anywhere">
            {names} {left.length === 1 ? "has" : "have"} no Git remote, so{" "}
            {left.length === 1 ? "it won’t" : "they won’t"} be available on your
            other computers.
          </span>
        </p>
      )}
    </div>
  )
}
