import { SidebarMenu } from "@repo/ui/components/sidebar"
import { FolderPlus } from "lucide-react"

import { NavItem } from "@/components/sidebar/nav-item"
import { ProjectItem } from "@/components/sidebar/project-item"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import { routes } from "@/lib/routes"
import type { Project } from "@/models/project"

interface Props {
  projects: Project[]
}

/**
 * Projects with their recent chats, or a quiet "New project" row when there
 * are none yet.
 */
export function ProjectsSection({ projects }: Props) {
  return (
    <SidebarSection label="Projects">
      <SidebarMenu className="gap-0.5 py-0.5">
        {projects.length === 0 ? (
          <NavItem
            link={{ to: routes.projects.path }}
            label="New project"
            icon={FolderPlus}
            quiet
          />
        ) : (
          projects.map((project) => (
            <ProjectItem key={project.id} project={project} />
          ))
        )}
      </SidebarMenu>
    </SidebarSection>
  )
}
