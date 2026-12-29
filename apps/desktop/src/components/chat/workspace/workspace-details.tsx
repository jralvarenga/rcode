import { Button } from "@repo/ui/components/button"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { FileDiff, Files, FileText, Folder, Laptop, X } from "lucide-react"
import { z } from "zod"
import { ChatIssues } from "@/components/chat/workspace/chat-issues"
import { ChatPullRequests } from "@/components/chat/workspace/chat-pull-requests"
import { GitActions } from "@/components/chat/workspace/git-actions"
import { MoreDetails } from "@/components/chat/workspace/more-details"
import { OpenIn } from "@/components/chat/workspace/open-in"
import { WorkspaceScripts } from "@/components/chat/workspace/workspace-scripts"
import { WorkspacePicker } from "@/components/chat/workspace-picker"
import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ChatWorktree } from "@/components/worktrees/chat-worktree"
import type { ChatPullRequest } from "@/hooks/chat/use-pull-request"
import type { useWorkspaceChanges } from "@/hooks/chat/use-workspace-changes"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { usePreferences } from "@/lib/chat/preferences"
import type { PullRequest } from "@/lib/chat/pull-requests"
import { folderName } from "@/lib/chat/workspaces"
import { callDesktop } from "@/lib/desktop"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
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
  /** The pull request of the checked-out branch, when there is one. */
  branchPullRequest?: PullRequest
  changes: ReturnType<typeof useWorkspaceChanges>
  /** Asks for a pull request to link. Missing until the chat is sent. */
  onLinkPullRequest?: () => void
  /** The links of the issues it's about. */
  issues: readonly string[]
  /** Asks for an issue to link. Missing until the chat is sent. */
  onLinkIssue?: () => void
  onPlans?: () => void
  /** Finds a file to read. Missing while there is no folder. */
  onFiles?: () => void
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
  branchPullRequest,
  changes,
  onLinkPullRequest,
  issues,
  onLinkIssue,
  onPlans,
  onFiles,
  onChanges,
  onClose,
  docked,
  onFolderChange,
  onWorkspaceChange,
}: Props) {
  const folders = usePreferences((state) => state.folders)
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
        <Laptop
          aria-hidden="true"
          className="size-4 shrink-0 text-nav-terminals"
        />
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
            {project ? (
              <ProjectGlyph className="size-4 shrink-0" icon={project.icon} />
            ) : (
              <Folder
                aria-hidden="true"
                className="size-4 shrink-0 text-nav-projects"
              />
            )}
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
        issues.length > 0 ||
        changes.data ||
        changes.error ||
        onLinkPullRequest ||
        onPlans ||
        onFiles) && (
        <div className="mt-1 flex flex-col border-t pt-1">
          {folder && (
            <ChatWorktree
              folder={folder}
              onChoose={onWorkspaceChange}
              workspace={workspace}
            />
          )}
          <ChatPullRequests
            chatId={chatId}
            onLink={onLinkPullRequest}
            onOpen={onClose}
            pullRequests={pullRequests}
            rowClassName={row}
          />
          <ChatIssues
            chatId={chatId}
            issues={issues}
            onLink={onLinkIssue}
            onOpen={onClose}
            rowClassName={row}
          />
          {onPlans && (
            <Button className={row} onClick={onPlans} size="sm" variant="ghost">
              <FileText className="text-nav-docs" /> Plans
            </Button>
          )}
          {onFiles && (
            <Button className={row} onClick={onFiles} size="sm" variant="ghost">
              <Files className="text-nav-docs" /> Files
            </Button>
          )}
          {(changes.data || changes.error) && (
            <Button
              className={row}
              onClick={onChanges}
              size="sm"
              variant="ghost"
            >
              <FileDiff className="text-nav-terminals" /> Changes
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
          {folder && checkout && (
            <GitActions
              branchPullRequest={branchPullRequest}
              chatId={chatId}
              checkout={checkout}
              docked={docked}
              folder={folder}
              onClose={onClose}
            />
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
      <MoreDetails chatId={chatId} context={context} />
    </>
  )
}
