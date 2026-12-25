import { Button } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"
import { Folder, Network, Pencil, SquarePen } from "lucide-react"

import { DescriptionSection } from "@/components/projects/description/description-section"
import { ProjectChats } from "@/components/projects/project-chats"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { WorktreesSection } from "@/components/worktrees/worktrees-section"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { folderName, relativePath } from "@/lib/chat/workspaces"
import { openProjectDialog } from "@/lib/projects/dialog"

interface Props {
  projectId: string
}

/** A project: where its files are, its worktrees, and its chats. */
export function ProjectPage({ projectId }: Props) {
  const { active, archived } = useChatList()
  const startChat = useStartChat()
  // A folder can have nothing but archived chats.
  const project = [...active.projects, ...archived.projects].find(
    ({ id }) => id === projectId
  )

  if (!project) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-muted-foreground">
          This project isn’t here anymore.
        </p>
        <Button render={<Link to="/projects" />} variant="outline">
          See all projects
        </Button>
      </div>
    )
  }

  const { name, icon, folders, recentChats, settledChats } = project
  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 pt-8 pb-12">
        <header className="flex items-center gap-4">
          <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-muted/60">
            <ProjectGlyph className="size-7" icon={icon} />
          </span>
          <h1 className="min-w-0 flex-1 truncate text-xl font-medium">
            {name}
          </h1>
          <Button
            onClick={() => openProjectDialog({ kind: "edit", project })}
            variant="outline"
          >
            <Pencil />
            Edit
          </Button>
          <Button onClick={() => void startChat(folders[0])}>
            <SquarePen />
            New chat
          </Button>
        </header>
        <WorktreesSection project={project} />
        <DescriptionSection key={project.id} project={project} />
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm text-muted-foreground">
              {folders.length === 1 ? "Folder" : "Folders"}
            </h2>
            <Button
              render={<Link to="/docs" search={{ project: projectId }} />}
              size="sm"
              variant="ghost"
            >
              <Network />
              Knowledge graph
            </Button>
          </div>
          {folders.length > 1 && (
            <p className="text-sm text-muted-foreground">
              A chat starts in one folder, and its agent can work in all of
              them.
            </p>
          )}
          <ul className="divide-y overflow-hidden rounded-xl border">
            {folders.map((folder) => (
              <li
                className="group flex h-14 items-center gap-3 px-4"
                key={folder}
              >
                <Folder
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="flex min-w-0 flex-1 flex-col text-sm">
                  <span className="truncate">{folderName(folder)}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {relativePath(folder, undefined)}
                  </span>
                </span>
                {folders.length > 1 && (
                  <Button
                    aria-label={`New chat in ${folderName(folder)}`}
                    onClick={() => void startChat(folder)}
                    size="sm"
                    variant="ghost"
                  >
                    New chat
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="text-sm text-muted-foreground">Chats</h2>
          {recentChats.length > 0 ? (
            <ProjectChats chats={recentChats} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {settledChats.length > 0
                ? "Nothing going on. Every chat here is settled."
                : "No chats yet. The first one you start here shows up in this list."}
            </p>
          )}
        </section>
        {settledChats.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2 text-sm text-muted-foreground">
              Settled
              <span className="font-mono text-xs tabular-nums">
                {settledChats.length}
              </span>
            </h2>
            <ProjectChats chats={settledChats} />
          </section>
        )}
      </div>
    </div>
  )
}
