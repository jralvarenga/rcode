import { Button } from "@repo/ui/components/button"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import {
  FileDiff,
  FileText,
  Folder,
  GitPullRequest,
  Laptop,
  X,
} from "lucide-react"
import { z } from "zod"
import { ContextMeter } from "@/components/chat/context-meter"
import { ChatStorage } from "@/components/chat/workspace/chat-storage"
import { OpenIn } from "@/components/chat/workspace/open-in"
import { WorkspaceScripts } from "@/components/chat/workspace/workspace-scripts"
import { WorkspacePicker } from "@/components/chat/workspace-picker"
import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { ChatWorktree } from "@/components/worktrees/chat-worktree"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import type { ChatPullRequest } from "@/hooks/chat/use-pull-request"
import type { useWorkspaceChanges } from "@/hooks/chat/use-workspace-changes"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { usePreferences } from "@/lib/chat/preferences"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { folderName } from "@/lib/chat/workspaces"
import { callDesktop } from "@/lib/desktop"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { pullRequestLink } from "@/lib/pull-requests/links"
import type { ContextUsage } from "@/models/agents/usage"
import type { Workspace } from "@/models/chat"

const row = "w-full min-w-0 justify-start gap-2 px-2 text-left font-normal"

interface Props {
  /** The project's folder. */
  folder: string | undefined
  /** Where the agent works. Missing until its worktree is made. */
  checkout: string | undefined
  workspace: Workspace
  chatId: string
  context: ContextUsage | undefined
  pullRequests: ChatPullRequest[]
  changes: ReturnType<typeof useWorkspaceChanges>
  onPlans?: () => void
  onChanges: () => void
  onClose: () => void
  docked: boolean
  onFolderChange?: (folder: string | undefined) => void
  onWorkspaceChange?: (workspace: Workspace) => void
}

export function WorkspaceDetails({
  folder,
  checkout,
  workspace,
  chatId,
  context,
  pullRequests,
  changes,
  onPlans,
  onChanges,
  onClose,
  docked,
  onFolderChange,
  onWorkspaceChange,
}: Props) {
  const folders = usePreferences((state) => state.folders)
  const { linkClick } = useTabActions()
  const { data: worktrees } = useWorktrees(folder)
  const project = useProjectStore(({ projects }) =>
    findProject(projects, folder)
  )
  const machine = useQuery({
    queryKey: ["workspace-machine"],
    enabled: isTauri(),
    staleTime: Infinity,
    queryFn: () => callDesktop("workspace_machine", {}, z.string()),
  })

  return (
    <>
      <div className="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground">
        <Laptop aria-hidden="true" className="size-4 shrink-0" />
        <span className="flex-1 truncate">
          {machine.data || "This computer"}
        </span>
        {docked && (
          <Button
            aria-label="Close workspace details"
            onClick={onClose}
            size="icon-xs"
            variant="ghost"
          >
            <X />
          </Button>
        )}
      </div>
      {onFolderChange ? (
        <WorkspacePicker
          folders={folders}
          onChange={onFolderChange}
          triggerClassName={row}
          value={folder}
        />
      ) : (
        folder && (
          <div
            className="flex items-center gap-2 px-2 py-1.5 text-sm"
            title={folder}
          >
            <Folder
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="truncate">{folderName(folder)}</span>
          </div>
        )
      )}
      {folder && checkout && (
        <>
          <OpenIn folder={checkout} />
          {project && (
            <WorkspaceScripts
              checkout={checkout}
              folder={folder}
              project={project}
            />
          )}
        </>
      )}
      {(worktrees ||
        pullRequests.length > 0 ||
        changes.data ||
        changes.error ||
        onPlans) && (
        <div className="mt-1 flex flex-col border-t pt-1">
          {folder && (
            <ChatWorktree
              folder={folder}
              onChoose={onWorkspaceChange}
              workspace={workspace}
            />
          )}
          {pullRequests.map(({ url, found }) => {
            const address = readPullRequestUrl(url)
            if (!address) return null
            return (
              <Link
                className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
                key={url}
                {...pullRequestLink(url)}
                onClick={(event) => {
                  linkClick(url)(event)
                  onClose()
                }}
                title={found?.title ?? address.repository}
              >
                {found ? (
                  <PullRequestIcon
                    mergeable={found.mergeable}
                    state={found.state}
                  />
                ) : (
                  <GitPullRequest
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                )}
                <span className="truncate">
                  #{address.number} {found?.title ?? address.repository}
                </span>
                {found && (
                  <span className="ml-auto flex shrink-0 empty:hidden">
                    <ConflictsBadge
                      mergeable={found.mergeable}
                      state={found.state}
                    />
                  </span>
                )}
              </Link>
            )
          })}
          {onPlans && (
            <Button className={row} onClick={onPlans} size="sm" variant="ghost">
              <FileText /> Plans
            </Button>
          )}
          {(changes.data || changes.error) && (
            <Button
              className={row}
              onClick={onChanges}
              size="sm"
              variant="ghost"
            >
              <FileDiff /> Changes
              {changes.data && (
                <>
                  <span
                    className="min-w-0 truncate text-xs text-muted-foreground"
                    title={changes.data.base}
                  >
                    vs {changes.data.base}
                  </span>
                  <span className="ml-auto flex shrink-0 gap-1.5 font-mono text-xs">
                    <span className="text-success">
                      +{changes.data.additions}
                    </span>
                    <span className="text-destructive">
                      −{changes.data.deletions}
                    </span>
                  </span>
                </>
              )}
            </Button>
          )}
        </div>
      )}
      {!folder && !onFolderChange && pullRequests.length === 0 && (
        <p className="px-2 py-1 text-sm text-muted-foreground">
          No checkout for this chat.
        </p>
      )}
      {folder && changes.isLoading && (
        <p className="px-2 py-1 text-xs text-muted-foreground" role="status">
          Reading changes…
        </p>
      )}
      <section aria-label="Context" className="mt-2 border-t px-2 py-3">
        <ContextMeter context={context} showBreakdown />
      </section>
      <ChatStorage chatId={chatId} />
    </>
  )
}
