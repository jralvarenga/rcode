import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import { Input } from "@repo/ui/components/input"
import { useMutation } from "@tanstack/react-query"
import { Play, Plus } from "lucide-react"
import { useId, useState } from "react"

import { runScript } from "@/lib/projects/scripts"
import { saveProject, useProjectStore } from "@/lib/projects/store"
import type { Project } from "@/models/project"

interface Props {
  /** The project's folder. */
  folder: string
  /** Where they run: that folder, or a worktree of it. */
  checkout: string
  project: Project
}

export function WorkspaceScripts({ folder, checkout, project }: Props) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const save = useMutation({
    mutationFn: async ({
      name,
      command,
      runsInWorktrees,
    }: {
      name: string
      command: string
      runsInWorktrees: boolean
    }) => {
      const latest = useProjectStore
        .getState()
        .projects.find(({ id }) => id === project.id)
      if (!latest) throw new Error("This project was removed.")
      await saveProject({
        ...latest,
        scripts: [
          ...(latest.scripts ?? []),
          { id: crypto.randomUUID(), name, command, runsInWorktrees },
        ],
      })
    },
    onSuccess: () => setEditing(false),
  })
  const run = useMutation({
    mutationFn: (scriptId: string) =>
      runScript({
        projectId: project.id,
        scriptId,
        projectFolder: folder,
        folder: checkout,
      }),
  })
  return (
    <>
      {project.scripts?.map(({ id, name, command }) => (
        <Button
          className="w-full justify-start font-normal"
          disabled={run.isPending}
          key={id}
          onClick={() => run.mutate(id)}
          size="sm"
          title={command}
          variant="ghost"
        >
          <Play /> <span className="truncate">{name}</span>
        </Button>
      ))}
      {run.isPending && (
        <p className="px-2 text-xs text-muted-foreground" role="status">
          Running script… Output appears when the script stops.
        </p>
      )}
      {run.data?.timedOut && (
        <p className="px-2 text-xs text-destructive" role="alert">
          Script timed out and was stopped after two minutes.
        </p>
      )}
      {run.data && (!run.data.timedOut || run.data.output.trim()) && (
        <pre className="max-h-32 scroll-fade overflow-y-auto px-2 text-xs break-all whitespace-pre-wrap">
          {run.data.output.trim() ||
            (run.data.success ? "Script finished." : "Script failed.")}
        </pre>
      )}
      {(run.error || save.error) && (
        <p className="px-2 text-xs text-destructive" role="alert">
          {(run.error ?? save.error)?.message}
        </p>
      )}
      {editing ? (
        <form
          className="flex flex-col gap-2 p-2"
          onSubmit={(event) => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            const name = String(fields.get("name") ?? "").trim()
            const command = String(fields.get("command") ?? "").trim()
            const runsInWorktrees = fields.get("worktrees") !== null
            if (name && command) save.mutate({ name, command, runsInWorktrees })
          }}
        >
          <p className="text-xs text-muted-foreground">
            Use one-shot commands that finish within two minutes.
          </p>
          <Input
            aria-label="Script name"
            name="name"
            placeholder="Name"
            required
          />
          <Input
            aria-label="Shell command"
            name="command"
            placeholder="Shell command"
            required
          />
          <div className="flex items-center gap-2">
            <Checkbox id={id} name="worktrees" />
            <label className="text-xs" htmlFor={id}>
              Run in every new worktree
            </label>
          </div>
          <div className="flex justify-end gap-1">
            <Button
              onClick={() => {
                save.reset()
                setEditing(false)
              }}
              size="xs"
              type="button"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button disabled={save.isPending} size="xs" type="submit">
              Save script
            </Button>
          </div>
        </form>
      ) : (
        <Button
          className="w-full justify-start font-normal"
          onClick={() => setEditing(true)}
          size="sm"
          variant="ghost"
        >
          <Plus /> Add project script
        </Button>
      )}
    </>
  )
}
