import { FileText } from "lucide-react"
import type { ReactNode } from "react"

import { projectPath } from "@/lib/projects/projects"
import type { Project } from "@/models/project"

interface Props {
  /** Stands in for the file's name when there isn't one to show. */
  title?: string
  path?: string
  project?: Project
  /** Quiet text after the name. */
  note?: string
  actions?: ReactNode
  children: ReactNode
}

/** The page a description is on, with its file's name along the top. */
export function DescriptionSheet({
  title,
  path,
  project,
  note,
  actions,
  children,
}: Props) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <header className="flex h-12 items-center gap-2.5 pr-2 pl-5">
        <FileText
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span
          className="min-w-0 truncate font-mono text-[0.8125rem]"
          title={path}
        >
          {path && project ? projectPath(project, path) : title}
        </span>
        {note && (
          <span className="shrink-0 text-xs text-muted-foreground">{note}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {actions}
        </span>
      </header>
      {children}
    </div>
  )
}
