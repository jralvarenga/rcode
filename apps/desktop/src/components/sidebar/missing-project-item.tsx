import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { CloudDownload, CloudOff } from "lucide-react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { openProjectDialog } from "@/lib/projects/dialog"
import type { SyncedProject } from "@/models/synced-project"

interface Props {
  entry: SyncedProject
}

/** A synced project that isn't on this computer. A click offers to fetch it. */
export function MissingProjectItem({ entry }: Props) {
  function fetch(): void {
    openProjectDialog({ kind: "fetch", entry })
  }

  return (
    <SidebarRow>
      <ContextMenu>
        <ContextMenuTrigger className="pb-0.5">
          <SidebarMenuButton
            aria-label={`${entry.name}, not on this computer`}
            className="rounded-lg font-medium text-sidebar-foreground/50 transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none"
            onClick={fetch}
            title="Not on this computer"
          >
            <ProjectGlyph className="opacity-50" icon={entry.icon} />
            <span className="flex-1">{entry.name}</span>
            <CloudDownload aria-hidden="true" />
          </SidebarMenuButton>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-52" finalFocus="none">
          <ContextMenuItem onSelect={fetch}>
            <CloudDownload />
            Fetch…
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onSelect={() => openProjectDialog({ kind: "unsync", entry })}
            variant="destructive"
          >
            <CloudOff />
            Take out of settings…
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </SidebarRow>
  )
}
