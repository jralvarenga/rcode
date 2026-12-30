import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { House, Plus } from "lucide-react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { folderName } from "@/lib/chat/workspaces"
import { useProjectStore } from "@/lib/projects/store"
import { APP_SCOPE, projectScope } from "@/lib/terminal/store"

interface Props {
  onOpen: (scope: string, folder?: string) => void
}

/** Opens a terminal in one of the projects' folders, or the home folder. */
export function NewTerminalMenu({ onOpen }: Props) {
  const projects = useProjectStore((state) => state.projects)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
        <Plus />
        New terminal
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-72 min-w-52">
        {projects.flatMap((project) =>
          project.folders.map((folder) => (
            <DropdownMenuItem
              key={folder}
              onSelect={() => onOpen(projectScope(project.id), folder)}
              title={folder}
            >
              <ProjectGlyph project={project} />
              <span className="truncate">
                {project.folders.length > 1
                  ? `${project.name} · ${folderName(folder)}`
                  : project.name}
              </span>
            </DropdownMenuItem>
          ))
        )}
        {projects.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => onOpen(APP_SCOPE)}>
          <House />
          Home folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
