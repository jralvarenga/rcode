import { Badge } from "@repo/ui/components/badge"
import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useMutation } from "@tanstack/react-query"
import { FileJson } from "lucide-react"
import { useEffect } from "react"

import { LoadFailed } from "@/components/load-failed"
import { showWarning } from "@/lib/errors"
import {
  refreshProjectFile,
  useProjectFiles,
  writeProjectFile,
} from "@/lib/projects/project-file"
import { fileScriptState, importScript } from "@/lib/projects/scripts"
import { starterProjectFile } from "@/lib/projects/starter"
import type { Project } from "@/models/project"
import { PROJECT_FILE_NAME } from "@/models/project-file"

interface Props {
  project: Project
}

/**
 * The project's `rcode.json`: the scripts it offers, which run only once
 * imported as they read, or a button to write a first one (FR-PR-6).
 */
export function ProjectFileSection({ project }: Props) {
  const root = project.folders[0] ?? ""
  const state = useProjectFiles(({ files }) => files[root])
  const write = useMutation({
    mutationFn: () => writeProjectFile(root, starterProjectFile(project)),
    meta: { errorTitle: `Couldn’t write ${PROJECT_FILE_NAME}` },
  })
  const take = useMutation({
    mutationFn: importScript,
    meta: { errorTitle: "Couldn’t import the script" },
  })

  // Read again whenever the page opens, so an edit shows at once.
  useEffect(() => {
    if (root) void refreshProjectFile(root)
  }, [root])

  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 text-sm text-muted-foreground">
        <FileJson aria-hidden="true" className="size-3.5" />
        {PROJECT_FILE_NAME}
      </h2>
      {!state ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : state.status === "failed" ? (
        <LoadFailed
          refetch={async () => {
            await refreshProjectFile(root)
            const next = useProjectFiles.getState().files[root]
            return {
              error: next?.status === "failed" ? new Error(next.error) : null,
            }
          }}
          title={`Couldn’t read ${PROJECT_FILE_NAME}`}
        >
          {PROJECT_FILE_NAME} couldn’t be read, so nothing in it is used.
        </LoadFailed>
      ) : state.status === "missing" ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            Commit one to share this project’s scripts, icon and where new chats
            start with everyone who opens the repository in rcode.
          </p>
          <Button
            disabled={write.isPending}
            onClick={() => write.mutate()}
            size="sm"
            variant="outline"
          >
            Write {PROJECT_FILE_NAME}
          </Button>
        </div>
      ) : (
        <>
          {state.problems.length > 0 && (
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <p className="min-w-0 flex-1">
                Part of it couldn’t be used, so it was left out.
              </p>
              <Button
                onClick={() =>
                  showWarning(
                    `Part of ${PROJECT_FILE_NAME} was left out`,
                    state.problems.join(" "),
                    {
                      id: `project-file:${root}`,
                      action: { label: "OK", onAction: () => undefined },
                    }
                  )
                }
                size="xs"
                variant="outline"
              >
                Why
              </Button>
            </div>
          )}
          {state.file.scripts?.length ? (
            <ul className="divide-y overflow-hidden rounded-xl border">
              {state.file.scripts.map((script) => {
                const status = fileScriptState(project, script)
                return (
                  <li
                    className="flex items-center gap-4 px-4 py-3"
                    key={script.name}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
                      <span className="flex items-center gap-2">
                        <span className="truncate">{script.name}</span>
                        {status === "changed" && (
                          <Badge variant="outline">Changed</Badge>
                        )}
                      </span>
                      <code className="max-h-32 scroll-fade overflow-y-auto font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
                        {script.command}
                      </code>
                      {script.runsInWorktrees && (
                        <span className="text-xs text-muted-foreground">
                          Runs by itself in every new worktree.
                        </span>
                      )}
                    </div>
                    {status === "imported" ? (
                      <span className="text-sm text-muted-foreground">
                        Imported
                      </span>
                    ) : (
                      <Button
                        aria-label={`Import ${script.name}`}
                        disabled={take.isPending}
                        onClick={() =>
                          take.mutate({ projectId: project.id, script })
                        }
                        size="sm"
                        variant="outline"
                      >
                        {status === "changed" ? "Import again" : "Import"}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              It offers no scripts. Its settings show under Settings.
            </p>
          )}
          {state.file.scripts?.length ? (
            <p className="text-sm text-muted-foreground">
              Scripts from the repository never run until you import them, as
              written here.
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}
