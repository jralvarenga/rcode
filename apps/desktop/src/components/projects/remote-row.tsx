import { FolderGit2 } from "lucide-react"
import type { ReactNode } from "react"

import { HostIcon } from "@/components/host-icon"
import { describeRepository } from "@/lib/settings/repository"
import type { ProjectRemote } from "@/models/synced-project"

interface Props {
  remote: ProjectRemote
  detail?: string
  children?: ReactNode
}

/** A repository of a project that isn't on this computer. */
export function RemoteRow({ remote, detail, children }: Props) {
  const { name, hostname, host } = describeRepository(remote.url)
  return (
    <li className="flex h-14 items-center gap-3 px-4">
      {host ? (
        <HostIcon className="size-4" host={host} />
      ) : (
        <FolderGit2
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      )}
      <span className="flex min-w-0 flex-1 flex-col text-sm">
        <span className="truncate font-mono text-[13px]">
          {name}
          {remote.path && (
            <span className="text-muted-foreground">/{remote.path}</span>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {detail ?? hostname}
        </span>
      </span>
      {children}
    </li>
  )
}
