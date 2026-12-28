import { Button } from "@repo/ui/components/button"
import { Folder, TriangleAlert } from "lucide-react"

import { RemoteRow } from "@/components/projects/remote-row"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useProjectSync } from "@/hooks/settings/use-synced-projects"
import { folderName, relativePath } from "@/lib/chat/workspaces"
import { openProjectDialog } from "@/lib/projects/dialog"
import type { ListedProject } from "@/models/project"

interface Props {
  project: ListedProject
}

/** A project's folders, then what of it is only on other computers. */
export function ProjectFolders({ project }: Props) {
  const startChat = useStartChat()
  const { entry, missing, unavailable } = useProjectSync(project)
  const { folders, isSaved } = project

  return (
    <ul className="divide-y overflow-hidden rounded-xl border">
      {folders.map((folder) => (
        <li className="group flex h-14 items-center gap-3 px-4" key={folder}>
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
          {isSaved && unavailable.has(folder) && (
            <span
              className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
              title="It has no Git remote, so your other computers can’t get it."
            >
              <TriangleAlert
                aria-hidden="true"
                className="size-3.5 text-warning"
              />
              Only on this computer
            </span>
          )}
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
      {entry &&
        missing.map((remote) => (
          <RemoteRow
            detail="Not available on this computer"
            key={`${remote.url}:${remote.path}`}
            remote={remote}
          >
            <Button
              onClick={() =>
                openProjectDialog({ kind: "fetch", entry, project, missing })
              }
              size="sm"
              variant="outline"
            >
              Fetch
            </Button>
          </RemoteRow>
        ))}
    </ul>
  )
}
