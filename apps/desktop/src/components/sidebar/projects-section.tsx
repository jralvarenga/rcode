import { Button } from "@repo/ui/components/button"
import { SidebarMenu, SidebarMenuButton } from "@repo/ui/components/sidebar"
import { FolderPlus, Plus } from "lucide-react"
import { AnimatePresence } from "motion/react"
import { useState } from "react"

import { ChatFilter } from "@/components/sidebar/chat-filter"
import { MissingProjectItem } from "@/components/sidebar/missing-project-item"
import { ProjectItem } from "@/components/sidebar/project-item"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import { useMissingProjects } from "@/hooks/settings/use-synced-projects"
import { openProjectDialog } from "@/lib/projects/dialog"
import type { ChatView } from "@/models/chat"
import type { ListedProject } from "@/models/project"

interface Props {
  active: ListedProject[]
  archived: ListedProject[]
}

/**
 * Projects with their recent chats, or a quiet "New project" row when there
 * are none yet. Its archive lists the projects that have archived chats.
 */
export function ProjectsSection({ active, archived }: Props) {
  const [view, setView] = useState<ChatView>("active")
  const isArchive = view === "archived"
  const projects = isArchive ? archived : active
  const missing = useMissingProjects()
  return (
    <SidebarSection
      action={
        <div className="flex">
          <ChatFilter label="Projects" onChange={setView} view={view} />
          <Button
            aria-label="New project"
            className="size-6 rounded-md text-sidebar-foreground/65 hover:text-sidebar-accent-foreground"
            onClick={() => openProjectDialog()}
            size="icon-xs"
            title="New project"
            variant="ghost"
          >
            <Plus />
          </Button>
        </div>
      }
      id="section:projects"
      label={isArchive ? "Archived in projects" : "Projects"}
    >
      <SidebarMenu className="gap-0 pt-0.5">
        <AnimatePresence initial={false}>
          {isArchive && projects.length === 0 && (
            <SidebarRow key="empty">
              <p className="px-2 py-1 text-sm text-sidebar-foreground/70">
                No archived chats
              </p>
            </SidebarRow>
          )}
          {!isArchive && projects.length === 0 && missing.length === 0 && (
            <SidebarRow key="new">
              <div className="pb-0.5">
                <SidebarMenuButton
                  className="rounded-lg text-sidebar-foreground/70 transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none [&_svg]:text-sidebar-foreground/55 hover:[&_svg]:text-sidebar-accent-foreground"
                  onClick={() => openProjectDialog()}
                >
                  <FolderPlus />
                  <span>New project</span>
                </SidebarMenuButton>
              </div>
            </SidebarRow>
          )}
          {projects.map((project) => (
            <ProjectItem key={`${view}:${project.id}`} project={project} />
          ))}
          {!isArchive &&
            missing.map((entry) => (
              <MissingProjectItem entry={entry} key={`missing:${entry.id}`} />
            ))}
        </AnimatePresence>
      </SidebarMenu>
    </SidebarSection>
  )
}
