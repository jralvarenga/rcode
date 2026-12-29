import { Marker, MarkerContent, MarkerIcon } from "@repo/ui/components/marker"
import { FolderInput } from "lucide-react"

import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import type { ProjectMove } from "@/models/chat"

interface Props {
  move: ProjectMove
}

/**
 * Marks where a chat moved to another project. The replies above it worked in
 * the one it left, so they can't be undone from here.
 */
export function MoveMarker({ move }: Props) {
  const projects = useProjectStore((state) => state.projects)
  const place = (folder: string | undefined) =>
    folder ? workplaceName(projects, folder) : "No project"
  return (
    <Marker
      className="animate-appear motion-reduce:animate-none"
      variant="separator"
    >
      <MarkerIcon>
        <FolderInput />
      </MarkerIcon>
      <MarkerContent className="flex min-w-0 items-center gap-1">
        <span className="truncate" title={move.fromWorktree ?? move.from}>
          Moved from {place(move.from)} to {place(move.to)}
        </span>
      </MarkerContent>
    </Marker>
  )
}
