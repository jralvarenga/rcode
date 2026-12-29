import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@repo/ui/components/context-menu"
import { useNavigate } from "@tanstack/react-router"
import { revealItemInDir } from "@tauri-apps/plugin-opener"
import { Box, FolderOpen, FolderX, Pencil, SquarePen } from "lucide-react"

import { useStartChat } from "@/hooks/projects/use-start-chat"
import { isElsewhere } from "@/lib/host/host"
import { openProjectDialog } from "@/lib/projects/dialog"
import type { ListedProject } from "@/models/project"

interface Props {
  project: ListedProject
}

/** What a right-click on a project offers, inside a `ContextMenu`. */
export function ProjectMenu({ project }: Props) {
  const navigate = useNavigate()
  const startChat = useStartChat()
  const [folder] = project.folders
  return (
    <ContextMenuContent className="min-w-52" finalFocus="none">
      <ContextMenuItem onSelect={() => void startChat(folder)}>
        <SquarePen />
        New chat
      </ContextMenuItem>
      <ContextMenuItem
        onSelect={() =>
          void navigate({
            to: "/projects/$projectId",
            params: { projectId: project.id },
          })
        }
      >
        <Box />
        Open project
      </ContextMenuItem>
      <ContextMenuItem
        onSelect={() => openProjectDialog({ kind: "edit", project })}
      >
        <Pencil />
        Edit project…
      </ContextMenuItem>
      {folder && !isElsewhere() && (
        <ContextMenuItem onSelect={() => void revealItemInDir(folder)}>
          <FolderOpen />
          Show in folder
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        onSelect={() => openProjectDialog({ kind: "remove", project })}
        variant="destructive"
      >
        <FolderX />
        Remove project…
      </ContextMenuItem>
    </ContextMenuContent>
  )
}
