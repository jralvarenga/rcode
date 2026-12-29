import { Button } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"
import { FolderPlus, Plus } from "lucide-react"

import { MissingProjects } from "@/components/projects/missing-projects"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useMissingProjects } from "@/hooks/settings/use-synced-projects"
import { relativePath } from "@/lib/chat/workspaces"
import { openProjectDialog } from "@/lib/projects/dialog"
import { routes } from "@/lib/routes"
import type { ListedProject } from "@/models/project"

/** Every project, the last one used first. */
export function ProjectsPage() {
  const { projects } = useChatList().active
  const missing = useMissingProjects()

  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 pt-8 pb-12">
        <header className="flex items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-medium">{routes.projects.title}</h1>
            <p className="text-muted-foreground">
              {routes.projects.description}
            </p>
          </div>
          {projects.length + missing.length > 0 && (
            <Button onClick={() => openProjectDialog()}>
              <Plus />
              New project
            </Button>
          )}
        </header>
        {projects.length > 0 ? (
          <ul className="-mx-3 flex flex-col gap-0.5">
            {projects.map((project) => (
              <ProjectRow key={project.id} project={project} />
            ))}
          </ul>
        ) : missing.length > 0 ? null : (
          <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed px-6 py-16 text-center">
            <FolderPlus
              aria-hidden="true"
              className="size-8 text-muted-foreground"
            />
            <p className="max-w-xs text-muted-foreground">
              Choose a folder and its name and icon fill in by themselves.
            </p>
            <Button onClick={() => openProjectDialog()}>New project</Button>
          </div>
        )}
        {missing.length > 0 && <MissingProjects entries={missing} />}
      </div>
    </div>
  )
}

function ProjectRow({ project }: { project: ListedProject }) {
  const { id, name, icon, folders, recentChats, settledChats, snoozedChats } =
    project
  const [first, ...others] = folders
  const count = recentChats.length
  return (
    <li>
      <Link
        className="flex h-16 items-center gap-4 rounded-xl px-3 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
        params={{ projectId: id }}
        to="/projects/$projectId"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/60">
          <ProjectGlyph className="size-5" icon={icon} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{name}</span>
          <span className="truncate text-sm text-muted-foreground">
            {first && relativePath(first, undefined)}
            {others.length > 0 && ` and ${others.length} more`}
          </span>
        </span>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
          {count === 1 ? "1 chat" : `${count} chats`}
          {snoozedChats.length > 0 && ` · ${snoozedChats.length} snoozed`}
          {settledChats.length > 0 && ` · ${settledChats.length} settled`}
        </span>
      </Link>
    </li>
  )
}
