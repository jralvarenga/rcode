import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"

import { allowScript } from "@/lib/projects/scripts"
import type { Project } from "@/models/project"

interface Props {
  project: Project
}

/** The scripts that came from another computer, to read before they can run. */
export function PendingScripts({ project }: Props) {
  const allow = useMutation({
    mutationFn: allowScript,
    meta: { errorTitle: "Couldn’t allow the script" },
  })
  const pending = project.scripts?.filter(({ isPending }) => isPending) ?? []
  if (!pending.length) return null

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm text-muted-foreground">
        Scripts from another computer
      </h2>
      <ul className="divide-y overflow-hidden rounded-xl border">
        {pending.map((script) => (
          <li className="flex items-center gap-4 px-4 py-3" key={script.id}>
            <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              <span className="truncate">{script.name}</span>
              <code className="max-h-32 scroll-fade overflow-y-auto font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
                {script.command}
              </code>
              {script.runsInWorktrees && (
                <span className="text-xs text-muted-foreground">
                  Runs by itself in every new worktree.
                </span>
              )}
            </div>
            <Button
              aria-label={`Allow ${script.name}`}
              disabled={allow.isPending}
              onClick={() => allow.mutate({ projectId: project.id, script })}
              size="sm"
              variant="outline"
            >
              Allow
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
