import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Ellipsis, FileX2, FolderOpen, Pencil, Sparkles } from "lucide-react"
import { lazy, Suspense, useState } from "react"

import { DescriptionEmpty } from "@/components/projects/description/description-empty"
import { DescriptionProgress } from "@/components/projects/description/description-progress"
import { DescriptionProposal } from "@/components/projects/description/description-proposal"
import { DescriptionSheet } from "@/components/projects/description/description-sheet"
import { DescriptionText } from "@/components/projects/description/description-text"
import {
  pickDefaultModel,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { showFile } from "@/lib/agents/session"
import { resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import {
  describeProject,
  isRunning,
  useDescribeStore,
} from "@/lib/projects/describe"
import { descriptionOptions } from "@/lib/projects/description"
import { otherFolders } from "@/lib/projects/projects"
import { saveProject } from "@/lib/projects/store"
import { formatRelativeTime } from "@/lib/utils"
import type { ChatModel } from "@/models/chat"
import type { ListedProject, Project } from "@/models/project"

// The editor is big, and most visits only read.
const loadEditor = () =>
  import("@/components/projects/description/description-dialog")
const DescriptionDialog = lazy(loadEditor)

interface Props {
  project: ListedProject
}

/**
 * What the project is, from a Markdown file in its own folder. An agent can
 * write it, and every new chat is pointed to it.
 */
export function DescriptionSection({ project }: Props) {
  const {
    recentChats: _chats,
    settledChats: _settled,
    isSaved: _isSaved,
    ...plain
  } = project
  const navigate = useNavigate()
  const { data, error, refetch } = useQuery(descriptionOptions(project))
  const run = useDescribeStore(({ runs }) => runs[project.id])
  const [isEditing, setEditing] = useState(false)
  const preferences = usePreferences()
  const agents = useAgentModels()
  const [choice, setChoice] = useState<{ model?: ChatModel; effort?: string }>(
    {}
  )
  const model = choice.model ?? pickDefaultModel(agents, preferences.model)
  const effort =
    model && resolveEffort(model, choice.effort ?? preferences.effort)

  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
  })

  function write(): void {
    if (!data || !model) return
    void describeProject({
      project: plain,
      path: data.path,
      before: data.text,
      model,
      effort,
    })
  }

  /** Describes the project with a file, or with `PROJECT.md` again. */
  function choose(path: string | undefined): void {
    const saved: Project = {
      ...plain,
      id: project.isSaved ? project.id : crypto.randomUUID(),
      createdAt: project.isSaved ? project.createdAt : Date.now(),
      description: path,
    }
    action.mutate(async () => {
      await saveProject(saved)
      if (saved.id === project.id) return
      await navigate({
        to: "/projects/$projectId",
        params: { projectId: saved.id },
        replace: true,
      })
    })
  }

  return (
    <section aria-label="Description" className="flex flex-col gap-2">
      <h2 className="text-sm text-muted-foreground">Description</h2>
      {run && isRunning(run) ? (
        <DescriptionProgress projectId={project.id} run={run} />
      ) : run ? (
        <DescriptionProposal onRetry={write} projectId={project.id} run={run} />
      ) : error ? (
        <DescriptionSheet title="Description">
          <div className="flex flex-col items-start gap-3 px-5 pb-5">
            <p className="text-sm wrap-anywhere text-destructive" role="alert">
              {error.message}
            </p>
            <div className="flex gap-2">
              <Button
                onClick={() => void refetch()}
                size="sm"
                variant="outline"
              >
                Try again
              </Button>
              {project.description && (
                <Button
                  onClick={() => choose(undefined)}
                  size="sm"
                  variant="ghost"
                >
                  Use another file
                </Button>
              )}
            </div>
          </div>
        </DescriptionSheet>
      ) : !data ? (
        <Skeleton className="h-56 rounded-2xl" />
      ) : data.text?.trim() ? (
        <DescriptionSheet
          actions={
            <>
              <Button
                onClick={() => setEditing(true)}
                onPointerEnter={() => void loadEditor()}
                size="sm"
                variant="ghost"
              >
                <Pencil />
                Edit
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      aria-label="More about the description"
                      size="icon-sm"
                      variant="ghost"
                    />
                  }
                >
                  <Ellipsis />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem disabled={!model} onSelect={write}>
                    <Sparkles />
                    Update with {model?.name ?? "an agent"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      action.mutate(() => {
                        const [folder] = project.folders
                        const others = otherFolders([plain], folder)
                        return showFile(project.id, folder, others, data.path)
                      })
                    }
                  >
                    <FolderOpen />
                    Show in folder
                  </DropdownMenuItem>
                  {project.description && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => choose(undefined)}>
                        <FileX2 />
                        Stop using this file
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
          note={
            data.modifiedAt
              ? `Edited ${sinceText(new Date(data.modifiedAt))}`
              : undefined
          }
          path={data.path}
          project={plain}
        >
          <DescriptionText path={data.path} project={plain} text={data.text} />
        </DescriptionSheet>
      ) : (
        <DescriptionEmpty
          agents={agents}
          candidates={data.candidates}
          effort={effort}
          model={model}
          onChoose={choose}
          onEdit={() => setEditing(true)}
          onEffortChange={(effort) => setChoice({ ...choice, effort })}
          onModelChange={(model) => setChoice({ ...choice, model })}
          onPrepareEdit={() => void loadEditor()}
          onWrite={write}
          path={data.path}
          project={plain}
        />
      )}
      {action.error && (
        <p className="text-sm text-destructive" role="alert">
          {action.error.message}
        </p>
      )}
      {data && (
        <Suspense>
          {isEditing && (
            <DescriptionDialog
              description={data}
              onClose={() => setEditing(false)}
              project={plain}
            />
          )}
        </Suspense>
      )}
    </section>
  )
}

function sinceText(date: Date): string {
  const time = formatRelativeTime(date)
  if (time === "now") return "just now"
  return /^\d+[a-z]$/.test(time) ? `${time} ago` : `on ${time}`
}
