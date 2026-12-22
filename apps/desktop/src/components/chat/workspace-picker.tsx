import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import {
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  MessageCircle,
} from "lucide-react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { pickFolder, relativePath } from "@/lib/chat/workspaces"
import { openProjectDialog } from "@/lib/projects/dialog"
import { findProject, workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"

const NO_FOLDER = ""

interface Props {
  /** Folders opened before, in a project or not. */
  folders: readonly string[]
  value: string | undefined
  triggerClassName?: string
  onChange: (folder: string | undefined) => void
}

/** Chooses the folder the agent works in, or none for a quick chat. */
export function WorkspacePicker({
  folders,
  value,
  triggerClassName,
  onChange,
}: Props) {
  const projects = useProjectStore((state) => state.projects)
  const name = value ? workplaceName(projects, value) : "No project"
  const inProjects = projects.toReversed().flatMap(({ folders }) => folders)
  const others = folders.filter((folder) => !inProjects.includes(folder))

  /** Opens the system's folder dialog and keeps the choice if it's closed. */
  async function openFolder(): Promise<void> {
    const folder = await pickFolder()
    if (folder) onChange(folder)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Project: ${name}`}
        render={
          <Button className={triggerClassName} size="sm" variant="ghost" />
        }
      >
        <FolderMark className="size-3.5 shrink-0" folder={value} />
        <span className="truncate">{name}</span>
        <ChevronDown className="size-3 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(20rem,var(--available-height))] w-72"
      >
        <DropdownMenuRadioGroup
          onValueChange={(folder) => onChange(folder || undefined)}
          value={value ?? NO_FOLDER}
        >
          {[...inProjects, ...others].map((folder) => (
            <DropdownMenuRadioItem closeOnSelect key={folder} value={folder}>
              <FolderMark
                className="mt-0.5 size-4 self-start"
                folder={folder}
              />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">
                  {workplaceName(projects, folder)}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {relativePath(folder, undefined)}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem closeOnSelect value={NO_FOLDER}>
            <MessageCircle className="text-muted-foreground" />
            No project
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openProjectDialog()}>
          <FolderPlus />
          New project…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void openFolder()}>
          <FolderOpen />
          Open folder…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface MarkProps {
  folder: string | undefined
  className: string
}

/** The icon of the project a folder is in, or a plain one. */
function FolderMark({ folder, className }: MarkProps) {
  const projects = useProjectStore((state) => state.projects)
  const project = findProject(projects, folder)
  if (project) return <ProjectGlyph className={className} icon={project.icon} />
  const Icon = folder ? Folder : MessageCircle
  return (
    <Icon
      aria-hidden="true"
      className={cn("text-muted-foreground", className)}
    />
  )
}
